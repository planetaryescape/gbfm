import { byPart, PARTS, type ByPart, type Part } from './contracts'
import {
  nearestBeat,
  playhead,
  adjustLoop,
  snapLoopToGrid,
  snapToHit,
  type LoopGrip,
  type LoopRegion,
} from './loop'
import { planSeam, prepareLoopBuffer } from './seam'

const CLIP_SECONDS = 29.9

const CACHED_TRACKS = 3

const LOADING_DELAY_MS = 120

const SHORTEST_LOOP = 0.05

type TrackMode = 'stems' | 'preview'

interface Graph {
  readonly context: AudioContext
  readonly output: GainNode
  readonly analyser: AnalyserNode
  readonly bins: Uint8Array<ArrayBuffer>
}

type Loaded =
  | { readonly kind: 'stems'; readonly buffers: ByPart<AudioBuffer> }
  | { readonly kind: 'preview'; readonly buffer: AudioBuffer }

interface Voice {
  readonly sources: ReadonlyArray<AudioBufferSourceNode>
  readonly gain: GainNode
  readonly parts: ByPart<GainNode> | null
  readonly buffers: ByPart<AudioBuffer> | null
  readonly preview: AudioBuffer | null
  readonly length: number
  startedAt: number
}

export interface DeckOptions {
  readonly mediaUrl: (path: string) => string
  readonly volume: number
  readonly onStarted: () => void
  readonly onChange: () => void
  readonly onEnded: () => void
  readonly onFailed: () => void
}

interface TrackTiming {
  readonly loop?: LoopRegion
  readonly beats?: ReadonlyArray<number>
}

export const createDeck = (options: DeckOptions) => {
  const requests = new AbortController()
  const cache = new Map<string, Promise<Loaded>>()
  let graph: Graph | null = null
  let voice: Voice | null = null
  let decoded: Loaded | null = null
  let track: string | null = null
  let trackMode: TrackMode = 'stems'
  let position = 0
  let duration = CLIP_SECONDS
  let turn = 0
  let pending = false
  let loading = false
  let loadingTimer: ReturnType<typeof setTimeout> | undefined
  const arrived = new Map<string, number>()
  let looping = false
  let region: LoopRegion | null = null
  let preferredLoop: LoopRegion | null = null
  let beatGrid: ReadonlyArray<number> = []
  let volume = options.volume
  let muted = false
  let audible: (part: Part) => boolean = () => true

  const openGraph = (): Graph => {
    if (!graph) {
      const context = new AudioContext()
      const output = context.createGain()
      const analyser = context.createAnalyser()
      output.gain.value = muted ? 0 : volume
      analyser.fftSize = 256
      analyser.connect(output).connect(context.destination)
      graph = { context, output, analyser, bins: new Uint8Array(analyser.frequencyBinCount) }
    }

    void graph.context.resume()

    return graph
  }

  const beginLoading = () => {
    pending = true
    clearTimeout(loadingTimer)
    loadingTimer = setTimeout(() => {
      loading = true
      options.onChange()
    }, LOADING_DELAY_MS)
  }

  const endLoading = () => {
    pending = false
    loading = false
    clearTimeout(loadingTimer)
  }

  const decodeStem = async (id: string, part: Part, context: AudioContext) => {
    const response = await fetch(options.mediaUrl(`stems/${id}/${part}.mp3`), {
      signal: requests.signal,
    })

    if (!response.ok) throw new Error(`Could not load ${part}`)

    const buffer = await context.decodeAudioData(await response.arrayBuffer())
    arrived.set(id, (arrived.get(id) ?? 0) + 1)

    if (loading && id === track) options.onChange()

    return buffer
  }

  const load = (id: string, mode: TrackMode, context: AudioContext) => {
    const key = `${mode}:${id}`
    const held = cache.get(key)

    if (held) return held

    arrived.set(id, 0)

    const job: Promise<Loaded> =
      mode === 'preview'
        ? fetch(options.mediaUrl(`audio/${id}.mp3`), { signal: requests.signal }).then(
            async (response) => {
              if (!response.ok) throw new Error('Could not load preview')

              const buffer = await context.decodeAudioData(await response.arrayBuffer())

              return { kind: 'preview', buffer }
            },
          )
        : Promise.all([
            decodeStem(id, 'drums', context),
            decodeStem(id, 'bass', context),
            decodeStem(id, 'vocals', context),
            decodeStem(id, 'other', context),
          ]).then(([drums, bass, vocals, other]) => ({
            kind: 'stems' as const,
            buffers: { drums, bass, vocals, other },
          }))

    cache.set(key, job)
    job.catch(() => cache.delete(key))

    for (const cached of cache.keys()) {
      if (cache.size <= CACHED_TRACKS) break

      cache.delete(cached)
    }

    return job
  }

  const length = () => voice?.length ?? duration

  const time = () =>
    voice && graph
      ? playhead(graph.context.currentTime - voice.startedAt, voice.length, looping, region)
      : position

  const halt = () => {
    if (!voice || !graph) return

    position = time()
    const stopping = voice
    const now = graph.context.currentTime
    voice = null
    stopping.gain.gain.setTargetAtTime(0, now, 0.06)

    for (const source of stopping.sources) {
      source.onended = null
      source.stop(now + 0.4)
    }
  }

  const loopBounds = (end: number): LoopRegion => (looping && region ? region : [0, end])

  const start = async (from: number, anchoredAt?: number) => {
    const id = track

    if (id === null) return

    const current = ++turn
    const { context, analyser } = openGraph()
    halt()

    if (anchoredAt !== undefined) position = from
    beginLoading()
    let loaded: Loaded

    try {
      loaded = await load(id, trackMode, context)
    } catch {
      if (turn !== current) return

      endLoading()
      options.onFailed()

      return
    }

    if (turn !== current) return

    endLoading()
    decoded = loaded

    const end =
      loaded.kind === 'preview'
        ? loaded.buffer.duration
        : Math.min(...PARTS.map((part) => loaded.buffers[part].duration))

    duration = end

    if (region) {
      const first = Math.max(0, region[0])
      const last = Math.min(end, region[1])
      region = last - first >= SHORTEST_LOOP ? [first, last] : null
    }

    const [loopStart, loopEnd] = loopBounds(end)

    const rate =
      loaded.kind === 'preview' ? loaded.buffer.sampleRate : loaded.buffers.drums.sampleRate

    const frames =
      loaded.kind === 'preview'
        ? loaded.buffer.length
        : Math.min(...PARTS.map((part) => loaded.buffers[part].length))

    const seam = looping ? planSeam(rate, frames, [loopStart, loopEnd]) : null
    const prepared = new Map<AudioBuffer, AudioBuffer>()

    if (seam) {
      const originals =
        loaded.kind === 'preview' ? [loaded.buffer] : PARTS.map((part) => loaded.buffers[part])

      for (const buffer of originals) prepared.set(buffer, prepareLoopBuffer(context, buffer, seam))
    }

    const when = context.currentTime + 0.03
    const gain = context.createGain()
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(0.9, when + 0.15)
    gain.connect(analyser)
    const requested = anchoredAt === undefined ? from : from + Math.max(0, when - anchoredAt)
    const at = playhead(requested, end, looping, region)
    const offset = Math.max(0, Math.min(at, end - 0.05))
    let sources: ReadonlyArray<AudioBufferSourceNode>
    let parts: ByPart<GainNode> | null
    let buffers: ByPart<AudioBuffer> | null
    let preview: AudioBuffer | null

    if (loaded.kind === 'preview') {
      const buffer = loaded.buffer
      const source = context.createBufferSource()
      source.buffer = prepared.get(buffer) ?? buffer
      source.loop = looping
      source.loopStart = loopStart
      source.loopEnd = loopEnd
      source.connect(gain)
      source.start(when, offset)
      sources = [source]
      parts = null
      buffers = null
      preview = buffer
    } else {
      const stems = loaded.buffers
      const partGains = byPart(() => context.createGain())
      sources = PARTS.map((part) => {
        const source = context.createBufferSource()
        source.buffer = prepared.get(stems[part]) ?? stems[part]
        source.loop = looping
        source.loopStart = loopStart
        source.loopEnd = loopEnd
        partGains[part].gain.value = audible(part) ? 1 : 0
        source.connect(partGains[part]).connect(gain)
        source.start(when, offset)

        return source
      })
      parts = partGains
      buffers = stems
      preview = null
    }

    voice = { sources, gain, parts, buffers, preview, startedAt: when - offset, length: end }
    const [first] = sources

    if (first)
      first.onended = () => {
        if (turn === current) options.onEnded()
      }

    options.onStarted()
    options.onChange()
  }

  const setLoop = (on: boolean, bounds: LoopRegion | null = preferredLoop) => {
    const at = time()
    const anchoredAt = graph?.context.currentTime
    looping = on
    region = on ? bounds : null

    if (voice) void start(at, anchoredAt)

    options.onChange()
  }

  const seek = (at: number) => {
    position = at

    if (voice) void start(at)
    else options.onChange()
  }

  const applyVolume = () => {
    if (graph)
      graph.output.gain.setTargetAtTime(muted ? 0 : volume, graph.context.currentTime, 0.02)

    options.onChange()
  }

  const pause = () => {
    turn++
    endLoading()
    halt()
    options.onChange()
  }

  const channels = (): ReadonlyArray<Float32Array> => {
    if (voice?.preview) return [voice.preview.getChannelData(0)]

    const buffers = voice?.buffers

    return buffers ? PARTS.map((part) => buffers[part].getChannelData(0)) : []
  }

  const snapEdge = (at: number, reach: number) => {
    const rate = voice?.preview?.sampleRate ?? voice?.buffers?.drums.sampleRate ?? 1

    return snapToHit(at, length(), channels(), rate, reach)
  }

  const adjust = (grip: LoopGrip, at: number, reach: number) => {
    if (!looping) return

    const heard = time()
    const target = nearestBeat(at, length(), beatGrid, reach) ?? at
    const next = adjustLoop(region ?? [0, length()], grip, target, length(), SHORTEST_LOOP)
    region = next
    preferredLoop = next

    if (!voice || !graph) return

    if (heard >= next[1]) {
      void start(next[0])

      return
    }

    voice = { ...voice, startedAt: graph.context.currentTime - heard }

    for (const source of voice.sources) {
      source.loopStart = next[0]
      source.loopEnd = next[1]
    }
  }

  const settleLoop = () => {
    if (voice) void start(time(), graph?.context.currentTime)

    options.onChange()
  }

  const play = () => start(position >= length() - 0.4 ? (region?.[0] ?? 0) : position)

  return {
    time,
    length,
    playing: () => voice !== null,
    pending: () => pending,
    loading: () => {
      if (!loading || track === null) return null

      return trackMode === 'preview'
        ? { arrived: 0, total: 1 }
        : { arrived: Math.min(PARTS.length, arrived.get(track) ?? 0), total: PARTS.length }
    },
    buffer: (part: Part) => {
      if (!decoded) return null

      return decoded.kind === 'preview' ? decoded.buffer : decoded.buffers[part]
    },
    looping: () => looping,
    region: () => region,
    volume: () => (muted ? 0 : volume),
    muted: () => muted,
    bass: () => {
      if (!voice || !graph) return 0

      graph.analyser.getByteFrequencyData(graph.bins)

      return ((graph.bins[1] ?? 0) + (graph.bins[2] ?? 0) + (graph.bins[3] ?? 0)) / 765
    },
    open: (id: string, mode: TrackMode = 'stems', timing: TrackTiming = {}) => {
      track = id
      trackMode = mode
      position = 0
      decoded = null
      region = null
      looping = false
      preferredLoop = timing.loop ?? null
      beatGrid = timing.beats ?? []

      return start(0)
    },
    preload: (id: string, mode: TrackMode = 'stems') => {
      if (graph) load(id, mode, graph.context).catch(() => undefined)
    },
    play,
    pause,
    rewind: () => {
      pause()
      position = 0
    },
    restart: () => start(region?.[0] ?? 0),
    seek,
    setLoop,
    adjust,
    settleLoop,
    loopBetween: (from: number, to: number, reach: number) => {
      const grid = snapLoopToGrid(from, to, length(), beatGrid, reach)
      const start = grid?.[0] ?? snapEdge(Math.min(from, to), reach)
      const end = grid?.[1] ?? snapEdge(Math.max(from, to), reach)

      if (end - start < SHORTEST_LOOP) return

      region = [start, end]
      preferredLoop = region
      looping = true
      seek(start)
    },
    setAudible: (next: (part: Part) => boolean) => {
      audible = next
      const parts = voice?.parts

      if (parts && graph)
        for (const part of PARTS)
          parts[part].gain.setTargetAtTime(next(part) ? 1 : 0, graph.context.currentTime, 0.025)
    },
    setVolume: (next: number) => {
      muted = next === 0

      if (next > 0) volume = next

      applyVolume()
    },
    toggleMute: () => {
      muted = !muted
      applyVolume()
    },
    dispose: () => {
      turn++
      endLoading()
      requests.abort()
      halt()
      cache.clear()
      void graph?.context.close()
      graph = null
    },
  }
}

export type Deck = ReturnType<typeof createDeck>
