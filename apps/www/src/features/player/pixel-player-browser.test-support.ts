import { BrowserHost, Html } from '@effect/ui/html'
import {
  AudioEngine,
  type AudioEngineContract,
  type EngineStatus,
  makeAudioPlayback,
  type AudioPlaybackController,
  PlayerStorageInMemory,
  PlayReporterNoop,
  QueueTrack,
} from '@gbfm/player'
import { Effect, Layer, ManagedRuntime, PubSub, Schema, Stream } from 'effect'

import { PlayerClient } from '../../player/runtime'
import { glyph, glyphs, type GlyphName } from '../../ui/icons'
import {
  LoadMembership,
  MembershipHttp,
  MembershipRequestError,
  SaveMembership,
} from '../public-actions/commands'
import { MembershipProvider } from '../public-actions/provider'
import { PlayerControlMessage, PlayerProviderMessage } from './domain'
import { playerCommandsLayer, PlayerProvider } from './provider'
import { PersistentPlayer } from './view'

// Deterministic, in-memory browser fixture for the fullscreen player and the pixel icon set.
// No audio is decoded, no network is reached and no account is written: the engine and the
// membership HTTP adapter below are fakes, and the spec aborts every unrouted request.

const params = new URL(location.href).searchParams

const art = params.get('art') ?? 'square'

const listener = { principalId: 'fixture-listener', principalKnown: true }

const track = (index: number, title: string, artwork: string) =>
  QueueTrack.make({
    id: `fixture-audio-${index}`,
    slug: `fixture-audio-${index}`,
    title,
    url: `${location.origin}/audio/${index}.mp3`,
    thumbnailUrl: `${location.origin}/art/${artwork}.svg`,
    type: 'mix',
    creators: [{ id: `fixture-creator-${index}`, name: 'Fixture Selector', username: 'fixture' }],
  })

const tracks = [
  track(1, 'Pixel Frequencies', art),
  track(2, 'Square Wave Sunday', 'square'),
  track(3, 'Eight Bit Dub', 'wide'),
]

const engineLog: Array<string> = []

const idle: EngineStatus = {
  sourceGeneration: null,
  isLoaded: false,
  playing: false,
  didJustFinish: false,
  currentTime: 0,
  duration: 0,
  isBuffering: false,
}

const fakeEngine = Layer.effect(
  AudioEngine,
  Effect.gen(function* () {
    const pubsub = yield* PubSub.unbounded<EngineStatus>()
    let status = idle

    const publish = (next: Partial<EngineStatus>, entry: string) =>
      Effect.suspend(() => {
        status = { ...status, ...next }
        engineLog.push(entry)
        document.body.dataset.engine = JSON.stringify({ ...status, log: engineLog })

        return PubSub.publish(pubsub, status).pipe(Effect.asVoid)
      })

    const engine: AudioEngineContract = {
      replace: (url, sourceGeneration, intent) =>
        publish(
          {
            sourceGeneration,
            isLoaded: true,
            duration: 240,
            currentTime: 0,
            playing: intent === 'play',
          },
          `replace:${new URL(url).pathname}`,
        ),
      clearSource: publish(idle, 'clear'),
      play: publish({ playing: true }, 'play'),
      pause: publish({ playing: false }, 'pause'),
      seekTo: (seconds) => publish({ currentTime: seconds }, `seek:${seconds}`),
      setVolume: (volume) => publish({}, `volume:${volume}`),
      setMuted: (muted) => publish({}, `muted:${muted}`),
      currentStatus: Effect.sync(() => status),
      changes: Stream.fromPubSub(pubsub),
      setNowPlaying: () => Effect.void,
      setPositionState: () => Effect.void,
      setCommandHandlers: () => Effect.void,
    }

    return engine
  }),
)

const membership = { favorited: params.get('favorite') === 'active', revision: 1 }

const json = (body: Readonly<Record<string, string | number | boolean | null>>, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })

const MutationBody = Schema.fromJsonString(
  Schema.Struct({
    requestId: Schema.String,
    expectedRevision: Schema.Number,
    audioId: Schema.optional(Schema.String),
  }),
)

const decodeMutationBody = (body: RequestInit['body']) => {
  return Schema.decodeUnknownSync(MutationBody)(body)
}

const fakeMembershipHttp = Layer.succeed(MembershipHttp, {
  request: (url, init) =>
    Effect.try({
      try: () => {
        if (!init?.method)
          return json({
            revision: membership.revision,
            favorited: membership.favorited,
            subscribed: null,
          })

        const body = decodeMutationBody(init.body)

        if (body.expectedRevision !== membership.revision) return json({}, 409)
        membership.favorited = init.method === 'POST'
        membership.revision += 1
        document.body.dataset.favorited = String(membership.favorited)

        return json({
          requestId: body.requestId,
          operationId: 'f'.repeat(64),
          targetKind: 'audio',
          targetId: body.audioId ?? decodeURIComponent(url.split('/').at(-1) ?? ''),
          desiredState: membership.favorited,
          revision: membership.revision,
          notifications: 'not_sent',
        })
      },
      catch: () => new MembershipRequestError(),
    }),
  requestId: Effect.succeed('00000000-0000-4000-8000-000000000001'),
})

const isGlyphName = (name: string): name is GlyphName => name in glyphs

const glyphNames = Object.keys(glyphs).filter(isGlyphName)

const FixtureControls = Html.component({
  name: 'PixelPlayerFixtureControls',
  model: Schema.Null,
  message: PlayerControlMessage,
  reads: { provider: PlayerProvider },
}).make({
  init: () => null,
  update: ($, message) => $.send(PlayerProvider, message),
  view: (h) =>
    h.main.attr('id', 'fixture').children(
      h.button
        .attr('type', 'button')
        .attr('id', 'open-player')
        .on('click', PlayerProviderMessage.RequestedToggleFullscreen())
        .children('Open fixture player'),
      h.ul
        .attr('aria-label', 'Pixel glyphs')
        .class('fixture-glyphs')
        .children(
          glyphNames.map((name) =>
            h.li
              .key(name)
              .attr('data-glyph', name)
              .children(glyph(h, name, 'size-6'), name),
          ),
        ),
    ),
})

const Fixture = Html.component({
  name: 'PixelPlayerFixture',
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    PlayerProvider(h, {
      key: 'pixel-player-fixture',
      props: { ...listener, returnTo: '/mixes' },
      view: () =>
        MembershipProvider(h, {
          props: listener,
          view: () => h.div.children(FixtureControls(h, {}), PersistentPlayer(h, {})),
        }),
    }),
})

const root = document.getElementById('app')

if (!root) throw new Error('Missing pixel player fixture root')

const runtime = ManagedRuntime.make(
  Layer.mergeAll(fakeEngine, PlayerStorageInMemory, PlayReporterNoop),
)

const controller = await new Promise<AudioPlaybackController>((resolve) => {
  runtime.runFork(
    Effect.scoped(
      makeAudioPlayback(runtime).pipe(
        Effect.tap((value) => Effect.sync(() => resolve(value))),
        Effect.andThen(Effect.never),
      ),
    ),
  )
})

await runtime.runPromise(controller.playAll(tracks))

Effect.runFork(
  BrowserHost.mount(Fixture, {}, root).pipe(
    Layer.provide(
      Layer.mergeAll(
        playerCommandsLayer.pipe(Layer.provide(Layer.succeed(PlayerClient, { controller }))),
        Layer.mergeAll(LoadMembership.layer, SaveMembership.layer).pipe(
          Layer.provide(fakeMembershipHttp),
        ),
      ),
    ),
    Layer.launch,
  ),
)

document.body.dataset.ready = 'true'
