import { byPart, PARTS, type ByPart, type Part } from './contracts'
import { playhead, snapToHit, type LoopRegion } from './loop'

const CLIP_SECONDS = 29.9

const CACHED_TRACKS = 3

const SHORTEST_LOOP = 0.3

interface Graph {
  readonly context: AudioContext
  readonly output: GainNode
  readonly analyser: AnalyserNode
  readonly bins: Uint8Array<ArrayBuffer>
}

interface Voice {
  readonly sources: ReadonlyArray<AudioBufferSourceNode>
  readonly gain: GainNode
  readonly parts: ByPart<GainNode>
  readonly buffers: ByPart<AudioBuffer>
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

export const createDeck = (options: DeckOptions) => {
  const requests = new AbortController()
  const cache = new Map<string, Promise<ByPart<AudioBuffer>>>()
  let graph: Graph | null = null
  let voice: Voice | null = null
  let track: string | null = null
  let position = 0
  let turn = 0
  let looping = false
  let region: LoopRegion | null = null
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

  const load = (id: string, context: AudioContext) => {
    const held = cache.get(id)

    if (held) return held

    const decode = async (part: Part) => {
      const response = await fetch(options.mediaUrl(`stems/${id}/${part}.mp3`), {
        signal: requests.signal,
      })

      if (!response.ok) throw new Error(`Could not load ${part}`)

      return context.decodeAudioData(await response.arrayBuffer())
    }

    const job = Promise.all([
      decode('drums'),
      decode('bass'),
      decode('vocals'),
      decode('other'),
    ]).then(([drums, bass, vocals, other]) => ({ drums, bass, vocals, other }))

    cache.set(id, job)
    job.catch(() => cache.delete(id))

    for (const key of cache.keys()) {
      if (cache.size <= CACHED_TRACKS) break

      cache.delete(key)
    }

    return job
  }

  const length = () => voice?.length ?? CLIP_SECONDS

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

  const start = async (from: number) => {
    const id = track

    if (id === null) return

    const current = ++turn
    const { context, analyser } = openGraph()
    halt()
    let buffers: ByPart<AudioBuffer>

    try {
      buffers = await load(id, context)
    } catch {
      if (turn === current) options.onFailed()

      return
    }

    if (turn !== current) return

    const end = Math.min(...PARTS.map((part) => buffers[part].duration))
    const offset = Math.min(from, end - 0.05)
    const when = context.currentTime + 0.03
    const gain = context.createGain()
    gain.gain.setValueAtTime(0, when)
    gain.gain.linearRampToValueAtTime(0.9, when + 0.15)
    gain.connect(analyser)
    const parts = byPart(() => context.createGain())

    const sources = PARTS.map((part) => {
      const source = context.createBufferSource()
      const [loopStart, loopEnd] = loopBounds(end)
      source.buffer = buffers[part]
      source.loop = looping
      source.loopStart = loopStart
      source.loopEnd = loopEnd
      parts[part].gain.value = audible(part) ? 1 : 0
      source.connect(parts[part]).connect(gain)
      source.start(when, offset)

      return source
    })

    voice = { sources, gain, parts, buffers, startedAt: when - offset, length: end }
    const [first] = sources

    if (first)
      first.onended = () => {
        if (turn === current) options.onEnded()
      }

    options.onStarted()
    options.onChange()
  }

  const setLoop = (on: boolean) => {
    const at = time()
    looping = on
    region = null

    if (voice && graph) {
      voice.startedAt = graph.context.currentTime - at

      for (const source of voice.sources) {
        source.loopStart = 0
        source.loopEnd = voice.length
        source.loop = on
      }
    }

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
    halt()
    options.onChange()
  }

  const play = () => start(position >= length() - 0.4 ? (region?.[0] ?? 0) : position)

  return {
    time,
    length,
    playing: () => voice !== null,
    looping: () => looping,
    region: () => region,
    volume: () => (muted ? 0 : volume),
    muted: () => muted,
    bass: () => {
      if (!voice || !graph) return 0

      graph.analyser.getByteFrequencyData(graph.bins)

      return ((graph.bins[1] ?? 0) + (graph.bins[2] ?? 0) + (graph.bins[3] ?? 0)) / 765
    },
    open: (id: string) => {
      track = id
      position = 0
      region = null
      looping = false

      return start(0)
    },
    preload: (id: string) => {
      if (graph) load(id, graph.context).catch(() => undefined)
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
    loopBetween: (from: number, to: number) => {
      const channels = voice ? PARTS.map((part) => voice?.buffers[part].getChannelData(0)) : []
      const samples = channels.flatMap((channel) => (channel ? [channel] : []))
      const rate = voice?.buffers.drums.sampleRate ?? 1
      const start = snapToHit(Math.min(from, to), length(), samples, rate)
      const end = snapToHit(Math.max(from, to), length(), samples, rate)

      if (end - start < SHORTEST_LOOP) return

      region = [start, end]
      looping = true
      seek(start)
    },
    setAudible: (next: (part: Part) => boolean) => {
      audible = next

      if (voice && graph)
        for (const part of PARTS)
          voice.parts[part].gain.setTargetAtTime(
            next(part) ? 1 : 0,
            graph.context.currentTime,
            0.025,
          )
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
      requests.abort()
      halt()
      cache.clear()
      void graph?.context.close()
      graph = null
    },
  }
}

export type Deck = ReturnType<typeof createDeck>
