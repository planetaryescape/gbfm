import { Mount, Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Effect, Queue, Schema, Stream } from 'effect'

import { PlayerMessage, PlayerProvider } from '../player/provider'
import { SpotifyProvider } from '../spotify/provider'
import { CanvasPlaylistTrack, canvasPlaylistTrack } from './contracts'
import { CanvasPlaylist } from './playlist'
import { loadCanvas } from './registry'
import { playlistStorage } from './storage'

export { hasCanvas } from './registry'

type CanvasMountEvent =
  | { readonly type: 'started' }
  | { readonly type: 'tracks'; readonly tracks: ReadonlyArray<CanvasPlaylistTrack> }
  | { readonly type: 'toggleTrack'; readonly id: string }
  | { readonly type: 'playlist'; readonly open: boolean }

const RunCanvas = Mount.makeStream(
  'RunCanvas',
  {
    args: {
      name: Schema.String,
      mediaBase: Schema.String,
      paused: Schema.Boolean,
      selectedIds: Schema.Array(Schema.String),
      playlistOpen: Schema.Boolean,
    },
  },
  (host: HTMLElement, args, changes) =>
    Stream.callback<CanvasMountEvent>(
      Effect.fnUntraced(function* (queue) {
        const [canvas, { runCanvas }] = yield* Effect.promise(() =>
          Promise.all([loadCanvas(args.name), import('./run')]),
        )

        if (!canvas) return

        const running = yield* Effect.acquireRelease(
          Effect.sync(() =>
            runCanvas(host, {
              canvas,
              mediaUrl: (path) => `${args.mediaBase}/${path}`,
              selectedIds: args.selectedIds,
              playlistOpen: args.playlistOpen,
              onStarted: () => Queue.offerUnsafe(queue, { type: 'started' }),
              onTracks: (tracks) =>
                Queue.offerUnsafe(queue, {
                  type: 'tracks',
                  tracks: tracks.map(canvasPlaylistTrack),
                }),
              onToggleTrack: (id) => Queue.offerUnsafe(queue, { type: 'toggleTrack', id }),
              onPlaylistOpen: (open) => Queue.offerUnsafe(queue, { type: 'playlist', open }),
            }),
          ),
          (running) => Effect.sync(running.dispose),
        )

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.paused) running.pause()
            running.update({
              selectedIds: [...next.selectedIds],
              playlistOpen: next.playlistOpen,
            })
          }),
        ).pipe(Effect.forkScoped)
      }),
    ),
)

export const ListeningCanvasMessage = UiSchema.TaggedEnum({
  StartedPlayback: {},
  CanvasLoaded: { tracks: Schema.Array(CanvasPlaylistTrack) },
  RestoredPlaylist: { scope: Schema.String, ids: Schema.Array(Schema.String) },
  ToggledTrack: { id: Schema.String },
  ChangedSelection: { ids: Schema.Array(Schema.String) },
  RequestedPlaylistOpen: { open: Schema.Boolean },
})

const messageFor = (event: CanvasMountEvent): typeof ListeningCanvasMessage.Type => {
  if (event.type === 'started') return ListeningCanvasMessage.StartedPlayback()

  if (event.type === 'tracks')
    return ListeningCanvasMessage.CanvasLoaded({ tracks: [...event.tracks] })

  if (event.type === 'toggleTrack') return ListeningCanvasMessage.ToggledTrack({ id: event.id })

  return ListeningCanvasMessage.RequestedPlaylistOpen({ open: event.open })
}

const knownSelection = (
  ids: ReadonlyArray<string>,
  tracks: ReadonlyArray<CanvasPlaylistTrack>,
): ReadonlyArray<string> => {
  if (tracks.length === 0) return [...new Set(ids)]

  const known = new Set(tracks.map((track) => track.id))

  return [...new Set(ids)].filter((id) => known.has(id))
}

const ListeningCanvasModel = Schema.Struct({
  scope: Schema.String,
  playlistOpen: Schema.Boolean,
  selectedIds: Schema.Array(Schema.String),
  tracks: Schema.Array(CanvasPlaylistTrack),
  restored: Schema.Boolean,
})

const scopeOf = (props: {
  readonly name: string
  readonly identity: string
  readonly contentId: string
}) => `${props.name}:${props.identity}:${props.contentId}`

export const ListeningCanvas = Html.component({
  name: 'ListeningCanvas',
  props: Schema.Struct({
    name: Schema.String,
    mediaBase: Schema.String,
    identity: Schema.String,
    contentId: Schema.String,
    title: Schema.String,
  }),
  model: ListeningCanvasModel,
  message: ListeningCanvasMessage,
  restore: false,
  reads: {
    provider: { owner: PlayerProvider, optional: true },
    spotify: SpotifyProvider,
  },
}).make({
  init: ({ props }) => ({
    scope: scopeOf(props),
    playlistOpen: false,
    selectedIds: [],
    tracks: [],
    restored: false,
  }),
  subscriptions: ({ props }) => [
    Subscription.make(
      'canvas-playlist-restore',
      [props.name, props.identity, props.contentId],
      () =>
        Stream.sync(() =>
          ListeningCanvasMessage.RestoredPlaylist({
            scope: scopeOf(props),
            ids: [
              ...playlistStorage(props.name, {
                identity: props.identity,
                contentId: props.contentId,
              }).read(),
            ],
          }),
        ),
    ),
  ],
  update: {
    StartedPlayback: ($) =>
      $.reads.provider?.snapshot.transport.isPlaying
        ? $.send(PlayerProvider, PlayerMessage.RequestedTogglePlayPause())
        : $.model,
    CanvasLoaded: ($, { tracks }) => {
      const selectedIds = knownSelection($.model.selectedIds, tracks)

      return $.evolve({ tracks, selectedIds })
    },
    RestoredPlaylist: ($, { scope, ids }) => {
      const currentScope = scopeOf($.props)

      if (scope !== currentScope) return $.model

      if ($.model.scope === scope && $.model.restored) return $.model

      return $.evolve({
        scope,
        selectedIds: knownSelection(ids, $.model.tracks),
        restored: true,
      })
    },
    ToggledTrack: ($, { id }) => {
      if (!$.model.tracks.some((track) => track.id === id)) return $.model

      const scope = scopeOf($.props)

      const storage = playlistStorage($.props.name, {
        identity: $.props.identity,
        contentId: $.props.contentId,
      })

      const base =
        $.model.scope === scope && $.model.restored ? $.model.selectedIds : [...storage.read()]

      const selectedIds = base.includes(id)
        ? base.filter((selected) => selected !== id)
        : [...base, id]

      storage.write(selectedIds)

      return $.evolve({ scope, selectedIds, restored: true })
    },
    ChangedSelection: ($, { ids }) => {
      const scope = scopeOf($.props)

      const storage = playlistStorage($.props.name, {
        identity: $.props.identity,
        contentId: $.props.contentId,
      })

      const selectedIds = knownSelection(ids, $.model.tracks)

      storage.write(selectedIds)

      return $.evolve({ scope, selectedIds, restored: true })
    },
    RequestedPlaylistOpen: ($, { open }) => $.evolve({ playlistOpen: open }),
  },
  view: (h, model) =>
    h.div.class('canvas-shell').children(
      h.div.class('listening-canvas').onMount(
        RunCanvas({
          name: h.props.name,
          mediaBase: h.props.mediaBase,
          paused: h.reads.provider?.snapshot.transport.isPlaying ?? false,
          selectedIds: model.selectedIds,
          playlistOpen: model.playlistOpen,
        }).pipe(Mount.map(messageFor)),
      ),
      CanvasPlaylist(h, {
        key: `${h.props.identity}:${h.props.contentId}:${h.props.name}`,
        props: {
          name: h.props.name,
          identity: h.props.identity,
          contentId: h.props.contentId,
          title: h.props.title,
          mediaBase: h.props.mediaBase,
          open: model.playlistOpen,
          selectedIds: model.selectedIds,
          tracks: model.tracks,
          spotifyInteractive: h.reads.spotify.interactive,
          spotifyIdentity: h.reads.spotify.identity,
          spotifyRevision: h.reads.spotify.revision,
        },
        onEmit: {
          ChangedSelection: ({ ids }) => ListeningCanvasMessage.ChangedSelection({ ids }),
        },
      }),
    ),
})
