import { Mount, Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { Effect, Option, Queue, Schema, Stream } from 'effect'

import { PlayerMessage, PlayerProvider } from '../player/provider'
import { SpotifyProvider } from '../spotify/provider'
import { articleCopy } from './article-copy'
import { canonicalCanvas } from './boneless/canonical'
import { CanvasPlaylistSnapshot, CanvasPlaylistTrack, CanvasPresentation } from './contracts'
import { CanvasPlaylist } from './playlist'
import { loadCanvas } from './registry'
import { playlistStorage } from './storage'
import { canvasPlaylistTrack, normalizeRecordingSelection } from './track-identity'

export { hasCanvas } from './registry'

const fetchBody = async (url: string) => {
  const response = await fetch(url, {
    headers: { accept: 'application/json' },
    credentials: 'same-origin',
  })

  if (!response.ok) return undefined

  const body: unknown = await response.json()

  return body
}

const loadSnapshot = async (mediaBase: string) => {
  if (!mediaBase.startsWith('/api/')) return undefined

  try {
    const [snapshotBody, presentationBody] = await Promise.all([
      fetchBody(`${mediaBase}/playlist`),
      fetchBody(`${mediaBase}/presentation.json`),
    ])

    const snapshot = Option.getOrUndefined(
      Schema.decodeUnknownOption(CanvasPlaylistSnapshot)(snapshotBody),
    )

    if (!snapshot) return undefined

    const presentation = Option.getOrUndefined(
      Schema.decodeUnknownOption(CanvasPresentation)(presentationBody),
    )

    return { snapshot, presentation }
  } catch {
    return undefined
  }
}

type CanvasMountEvent =
  | { readonly type: 'started' }
  | { readonly type: 'tracks'; readonly tracks: ReadonlyArray<CanvasPlaylistTrack> }
  | { readonly type: 'toggleTrack'; readonly recordingId: string }
  | { readonly type: 'playlist'; readonly open: boolean }

const RunCanvas = Mount.makeStream(
  'RunCanvas',
  {
    args: {
      name: Schema.String,
      mediaBase: Schema.String,
      article: Schema.optional(RichContentDocument),
      textHref: Schema.String,
      paused: Schema.Boolean,
      selectedRecordingIds: Schema.Array(Schema.String),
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

        const loaded = yield* Effect.promise(() => loadSnapshot(args.mediaBase))

        const definition =
          canvas.name === 'boneless' && loaded && loaded.snapshot.tracks.length > 0
            ? canonicalCanvas(
                canvas,
                loaded.snapshot,
                loaded.presentation,
                articleCopy(args.article),
              )
            : canvas

        const running = yield* Effect.acquireRelease(
          Effect.sync(() =>
            runCanvas(host, {
              canvas: definition,
              textHref: args.textHref,
              mediaUrl: (path) => `${args.mediaBase}/${path}`,
              selectedRecordingIds: args.selectedRecordingIds,
              playlistOpen: args.playlistOpen,
              onStarted: () => Queue.offerUnsafe(queue, { type: 'started' }),
              onTracks: (tracks) =>
                Queue.offerUnsafe(queue, {
                  type: 'tracks',
                  tracks: tracks.flatMap((track) => {
                    const summary = canvasPlaylistTrack(track)

                    return summary ? [summary] : []
                  }),
                }),
              onToggleTrack: (recordingId) =>
                Queue.offerUnsafe(queue, { type: 'toggleTrack', recordingId }),
              onPlaylistOpen: (open) => Queue.offerUnsafe(queue, { type: 'playlist', open }),
            }),
          ),
          (running) => Effect.sync(running.dispose),
        )

        yield* Stream.runForEach(changes, (next) =>
          Effect.sync(() => {
            if (next.paused) running.pause()
            running.update({
              selectedRecordingIds: [...next.selectedRecordingIds],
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
  RestoredPlaylist: { scope: Schema.String, recordingIds: Schema.Array(Schema.String) },
  ToggledTrack: { recordingId: Schema.String },
  ChangedSelection: { recordingIds: Schema.Array(Schema.String) },
  RequestedPlaylistOpen: { open: Schema.Boolean },
})

const messageFor = (event: CanvasMountEvent): typeof ListeningCanvasMessage.Type => {
  if (event.type === 'started') return ListeningCanvasMessage.StartedPlayback()

  if (event.type === 'tracks')
    return ListeningCanvasMessage.CanvasLoaded({ tracks: [...event.tracks] })

  if (event.type === 'toggleTrack')
    return ListeningCanvasMessage.ToggledTrack({ recordingId: event.recordingId })

  return ListeningCanvasMessage.RequestedPlaylistOpen({ open: event.open })
}

const sameSelection = (left: ReadonlyArray<string>, right: ReadonlyArray<string>) =>
  left.length === right.length && left.every((value, index) => value === right[index])

const ListeningCanvasModel = Schema.Struct({
  scope: Schema.String,
  playlistOpen: Schema.Boolean,
  selectedRecordingIds: Schema.Array(Schema.String),
  tracks: Schema.Array(CanvasPlaylistTrack),
  restored: Schema.Boolean,
})

const scopeOf = (props: {
  readonly name: string
  readonly identity: string
  readonly contentId: string
}) => `${props.name}:${props.identity}:${props.contentId}`

const storageFor = (props: {
  readonly name: string
  readonly identity: string
  readonly contentId: string
}) =>
  playlistStorage(props.name, {
    identity: props.identity,
    contentId: props.contentId,
  })

export const ListeningCanvas = Html.component({
  name: 'ListeningCanvas',
  props: Schema.Struct({
    name: Schema.String,
    mediaBase: Schema.String,
    identity: Schema.String,
    contentId: Schema.String,
    title: Schema.String,
    article: Schema.optional(RichContentDocument),
    textHref: Schema.String,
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
    selectedRecordingIds: [],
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
            recordingIds: [...storageFor(props).read()],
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
      const selectedRecordingIds = normalizeRecordingSelection($.model.selectedRecordingIds, tracks)

      if (
        $.model.selectedRecordingIds.length > 0 &&
        !sameSelection(selectedRecordingIds, $.model.selectedRecordingIds)
      )
        storageFor($.props).write(selectedRecordingIds)

      return $.evolve({ tracks, selectedRecordingIds })
    },
    RestoredPlaylist: ($, { scope, recordingIds }) => {
      const currentScope = scopeOf($.props)

      if (scope !== currentScope) return $.model

      if ($.model.scope === scope && $.model.restored) return $.model

      const selectedRecordingIds = normalizeRecordingSelection(recordingIds, $.model.tracks)

      if ($.model.tracks.length > 0 && !sameSelection(selectedRecordingIds, recordingIds))
        storageFor($.props).write(selectedRecordingIds)

      return $.evolve({
        scope,
        selectedRecordingIds,
        restored: true,
      })
    },
    ToggledTrack: ($, { recordingId }) => {
      if (!$.model.tracks.some((track) => track.recordingId === recordingId)) return $.model

      const scope = scopeOf($.props)
      const storage = storageFor($.props)

      const raw =
        $.model.scope === scope && $.model.restored
          ? $.model.selectedRecordingIds
          : [...storage.read()]

      const base = normalizeRecordingSelection(raw, $.model.tracks)

      const selectedRecordingIds = base.includes(recordingId)
        ? base.filter((selected) => selected !== recordingId)
        : [...base, recordingId]

      storage.write(selectedRecordingIds)

      return $.evolve({ scope, selectedRecordingIds, restored: true })
    },
    ChangedSelection: ($, { recordingIds }) => {
      const scope = scopeOf($.props)
      const selectedRecordingIds = normalizeRecordingSelection(recordingIds, $.model.tracks)

      storageFor($.props).write(selectedRecordingIds)

      return $.evolve({ scope, selectedRecordingIds, restored: true })
    },
    RequestedPlaylistOpen: ($, { open }) => $.evolve({ playlistOpen: open }),
  },
  view: (h, model) =>
    h.div.class('canvas-shell').children(
      h.div.class('listening-canvas').onMount(
        RunCanvas({
          name: h.props.name,
          mediaBase: h.props.mediaBase,
          article: h.props.article,
          textHref: h.props.textHref,
          paused: h.reads.provider?.snapshot.transport.isPlaying ?? false,
          selectedRecordingIds: model.selectedRecordingIds,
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
          recordingIds: model.selectedRecordingIds,
          tracks: model.tracks,
          spotifyInteractive: h.reads.spotify.interactive,
          spotifyIdentity: h.reads.spotify.identity,
          spotifyRevision: h.reads.spotify.revision,
        },
        onEmit: {
          RequestedClose: () => ListeningCanvasMessage.RequestedPlaylistOpen({ open: false }),
          ChangedSelection: ({ recordingIds }) =>
            ListeningCanvasMessage.ChangedSelection({ recordingIds }),
        },
      }),
    ),
})
