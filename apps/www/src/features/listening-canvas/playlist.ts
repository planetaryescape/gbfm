import { Command, Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Data, Effect, Predicate, Schema, Stream } from 'effect'

import {
  browserPlaylistJournalStorage,
  playlistWriteJournalState,
} from '../../spotify/playlist-journal'
import { AppleActions } from '../apple-music/actions'
import { ApplePlaylist } from '../apple-music/playlist'
import { AppleProviderNoDeps } from '../apple-music/provider'
import { ReadSpotifyStatus } from '../spotify/commands'
import { SpotifyProviderMessage } from '../spotify/domain'
import { SpotifyLoadRecovery } from '../spotify/load-recovery'
import { SpotifyProvider } from '../spotify/provider'
import { CanvasPlaylistTrack } from './contracts'
import {
  appleSongLinks,
  missingSpotifyTracks,
  playlistAttemptKey,
  spotifyCopyText,
} from './playlist-sync'
import { PlaylistTarget, playlistTargetStorage } from './storage'

const CanvasPlaylistProps = Schema.Struct({
  name: Schema.String,
  identity: Schema.String,
  contentId: Schema.String,
  title: Schema.String,
  mediaBase: Schema.String,
  open: Schema.Boolean,
  recordingIds: Schema.Array(Schema.String),
  tracks: Schema.Array(CanvasPlaylistTrack),
  spotifyInteractive: Schema.Boolean,
  spotifyIdentity: Schema.String,
  spotifyRevision: Schema.Number,
})

const CanvasPlaylistModel = Schema.Struct({
  target: Schema.NullOr(PlaylistTarget),
  copyNotice: Schema.String,
  copyFailed: Schema.Boolean,
})

export const CanvasPlaylistEvents = UiSchema.TaggedEnum({
  ChangedSelection: { recordingIds: Schema.Array(Schema.String) },
  RequestedClose: {},
})

export const CanvasPlaylistMessage = UiSchema.TaggedEnum({
  RequestedClose: {},
  RestoredTarget: { target: Schema.NullOr(PlaylistTarget) },
  SelectedTarget: { playlistId: Schema.String },
  RemovedTrack: { recordingId: Schema.String },
  AddedWholeWalk: {},
  RequestedListPlaylists: {},
  RequestedInspect: {},
  RequestedAppend: {},
  RequestedConnect: {},
  RequestedRefreshStatus: {},
  RequestedCopy: {},
  CompletedCopy: { notice: Schema.String, failed: Schema.Boolean },
})

class ClipboardUnavailable extends Data.TaggedError('ClipboardUnavailable') {}

export const CopyCanvasPlaylist = Command.make(
  'CopyCanvasPlaylist',
  { args: { text: Schema.String } },
  ({ text }) =>
    Effect.tryPromise({
      try: () => {
        const clipboard = globalThis.navigator?.clipboard

        if (!clipboard) throw new Error('Clipboard unavailable')

        return clipboard.writeText(text)
      },
      catch: () => new ClipboardUnavailable(),
    }).pipe(
      Effect.match({
        onSuccess: () =>
          CanvasPlaylistMessage.CompletedCopy({
            notice: 'Copied. Open a playlist in the Spotify desktop app and paste.',
            failed: false,
          }),
        onFailure: () =>
          CanvasPlaylistMessage.CompletedCopy({
            notice: 'Your browser blocked copying.',
            failed: true,
          }),
      }),
    ),
)

const labels = {
  tracks: (count: number) => `${count} ${count === 1 ? 'track' : 'tracks'}`,
  playlistOption: (playlist: {
    readonly name: string
    readonly trackCount: number
    readonly owned: boolean
    readonly ownerName: string
  }) => {
    const tracks = `${playlist.trackCount} ${playlist.trackCount === 1 ? 'track' : 'tracks'}`

    if (playlist.owned) return `${playlist.name} (${tracks})`

    return `${playlist.name} (${tracks}, by ${playlist.ownerName})`
  },
}

export const CanvasPlaylist = Html.component({
  name: 'CanvasPlaylist',
  props: CanvasPlaylistProps,
  model: CanvasPlaylistModel,
  message: CanvasPlaylistMessage,
  events: CanvasPlaylistEvents,
  restore: false,
  reads: {
    spotify: SpotifyProvider,
    apple: { owner: AppleProviderNoDeps, optional: true },
  },
  queries: {
    status: {
      query: ReadSpotifyStatus,
      args: ({ props }) =>
        props.spotifyInteractive && props.open
          ? { identity: props.spotifyIdentity, revision: props.spotifyRevision }
          : undefined,
    },
  },
}).make({
  init: () => ({ target: null, copyNotice: '', copyFailed: false }),
  subscriptions: ({ props }) => [
    Subscription.make('canvas-playlist-target', [props.name, props.identity, props.contentId], () =>
      Stream.sync(() =>
        CanvasPlaylistMessage.RestoredTarget({
          target: playlistTargetStorage(props.name, {
            identity: props.identity,
            contentId: props.contentId,
          }).read(),
        }),
      ),
    ),
  ],
  update: {
    RequestedClose: ($) => $.emit(CanvasPlaylistEvents.RequestedClose()),
    RestoredTarget: ($, { target }) => $.evolve({ target }),
    SelectedTarget: ($, { playlistId }) => {
      const storage = playlistTargetStorage($.props.name, {
        identity: $.props.identity,
        contentId: $.props.contentId,
      })

      if (playlistId.length === 0) {
        storage.write(null)

        return $.evolve({ target: null, copyNotice: '', copyFailed: false })
      }

      const playlist = ($.reads.spotify.playlists ?? []).find(
        (candidate) => candidate.id === playlistId,
      )

      if (!playlist) return $.model

      const target: PlaylistTarget = {
        provider: 'spotify',
        playlistId: playlist.id,
        name: playlist.name,
      }

      storage.write(target)

      return $.evolve({ target, copyNotice: '', copyFailed: false }).send(
        SpotifyProvider,
        SpotifyProviderMessage.RequestedPlaylistInspect({ playlistId: playlist.id }),
      )
    },
    RemovedTrack: ($, { recordingId }) =>
      $.emit(
        CanvasPlaylistEvents.ChangedSelection({
          recordingIds: $.props.recordingIds.filter((selected) => selected !== recordingId),
        }),
      ),
    AddedWholeWalk: ($) =>
      $.emit(
        CanvasPlaylistEvents.ChangedSelection({
          recordingIds: [
            ...new Set([
              ...$.props.recordingIds,
              ...$.props.tracks.map((track) => track.recordingId),
            ]),
          ],
        }),
      ),
    RequestedListPlaylists: ($) => {
      const provider = $.reads.spotify

      if (!provider.interactive || provider.busy) return $.model

      return $.send(SpotifyProvider, SpotifyProviderMessage.RequestedPlaylistList())
    },
    RequestedInspect: ($) => {
      const provider = $.reads.spotify
      const target = $.model.target

      if (!provider.interactive || provider.busy || !target) return $.model

      return $.send(
        SpotifyProvider,
        SpotifyProviderMessage.RequestedPlaylistInspect({ playlistId: target.playlistId }),
      )
    },
    RequestedAppend: ($) => {
      const provider = $.reads.spotify
      const target = $.model.target
      const snapshot = provider.playlistSnapshot

      if (!provider.interactive || provider.busy || !target || !snapshot) return $.model

      if (snapshot.playlistId !== target.playlistId) return $.model

      const attemptKey = playlistAttemptKey($.props.name, $.props.contentId, target.playlistId)

      if (provider.playlistUncertain.includes(attemptKey)) return $.model

      const coverage = missingSpotifyTracks($.props.recordingIds, $.props.tracks, snapshot.uris)

      if (coverage.missingUris.length === 0 || coverage.missingUris.length > 100) return $.model

      return $.send(
        SpotifyProvider,
        SpotifyProviderMessage.RequestedPlaylistAppend({
          playlistId: target.playlistId,
          uris: coverage.missingUris,
          attemptKey,
        }),
      )
    },
    RequestedConnect: ($) => {
      const provider = $.reads.spotify

      if (!provider.interactive || provider.busy) return $.model

      return $.send(
        SpotifyProvider,
        SpotifyProviderMessage.RequestedPlayback({ action: 'connect', url: 'spotify:canvas' }),
      )
    },
    RequestedRefreshStatus: ($) =>
      $.send(SpotifyProvider, SpotifyProviderMessage.RequestedRefreshStatus()),
    RequestedCopy: ($) => {
      const text = spotifyCopyText($.props.recordingIds, $.props.tracks)

      if (text.length === 0) return $.model

      return $.evolve({ copyNotice: '', copyFailed: false }).run(CopyCanvasPlaylist.make({ text }))
    },
    CompletedCopy: ($, { notice, failed }) => $.evolve({ copyNotice: notice, copyFailed: failed }),
  },
  view: (h, model) => {
    const props = h.props
    const provider = h.reads.spotify
    const apple = h.reads.apple
    const byRecordingId = new Map(props.tracks.map((track) => [track.recordingId, track]))

    const chosen = props.recordingIds.flatMap((recordingId) => {
      const track = byRecordingId.get(recordingId)

      return track ? [track] : []
    })

    const result = h.queries.status
    const status = Predicate.isTagged(result, 'Success') ? result.value : null
    const statusUnavailable = Predicate.isTagged(result, 'Failure')
    const statusLoading = props.spotifyInteractive && status === null && !statusUnavailable
    const connected = status?.connected === true
    const target = model.target
    const playlists = provider.playlists

    const targetListed =
      target !== null && playlists?.some((playlist) => playlist.id === target.playlistId) === true

    const staleTarget = target !== null && playlists !== null && !targetListed
    const snapshot = provider.playlistSnapshot

    const currentSnapshot =
      target !== null && snapshot?.playlistId === target.playlistId ? snapshot : null

    const coverage = currentSnapshot
      ? missingSpotifyTracks(props.recordingIds, props.tracks, currentSnapshot.uris)
      : null

    const attemptKey = target
      ? playlistAttemptKey(props.name, props.contentId, target.playlistId)
      : null

    const accountId = status?.id ?? ''

    const journalState =
      target !== null && accountId.length > 0
        ? playlistWriteJournalState(browserPlaylistJournalStorage(), accountId, target.playlistId)
        : 'clear'

    const journalBlocked = journalState === 'blocked'
    const journalUnavailable = journalState === 'unavailable'

    const locked =
      (attemptKey !== null && provider.playlistUncertain.includes(attemptKey)) || journalBlocked

    const actionLabel = (pending: boolean, pendingText: string, label: string) =>
      pending ? pendingText : label

    const row = (track: CanvasPlaylistTrack) =>
      h.li.key(track.recordingId).children(
        h.img.attr('src', `${props.mediaBase}/art/${track.id}.jpg`).attr('alt', ''),
        h.div.children(h.b.children(track.title), h.span.children(track.artist)),
        h.button
          .attr('type', 'button')
          .attr('aria-label', `Remove ${track.title}`)
          .on('click', CanvasPlaylistMessage.RemovedTrack({ recordingId: track.recordingId }))
          .children('Remove'),
      )

    const local = [
      chosen.length === 0
        ? h.p.children('Nothing here yet. Add tracks as you listen, or take the whole walk.')
        : h.ol.children(...chosen.map(row)),
      h.div
        .class('canvas-playlist-actions')
        .children(
          chosen.length > 0 &&
            h.button
              .attr('type', 'button')
              .class('is-primary')
              .on('click', CanvasPlaylistMessage.RequestedCopy())
              .children('Copy for Spotify'),
          chosen.length < props.tracks.length &&
            h.button
              .attr('type', 'button')
              .on('click', CanvasPlaylistMessage.AddedWholeWalk())
              .children('Save all tracks'),
        ),
      model.copyNotice.length > 0 &&
        h.p
          .attr('role', model.copyFailed ? 'alert' : 'status')
          .class('canvas-playlist-notice')
          .children(model.copyNotice),
    ]

    const targetSection =
      target !== null &&
      h.div
        .class('canvas-playlist-target')
        .children(
          h.p.children(`Playlist: ${target.name}`),
          staleTarget &&
            h.p
              .attr('role', 'status')
              .children(
                'This saved playlist is not in your current list. Choose another playlist.',
              ),
        )

    const picker =
      provider.playlists === null
        ? h.button
            .attr('type', 'button')
            .disabled(!props.spotifyInteractive || provider.busy)
            .on('click', CanvasPlaylistMessage.RequestedListPlaylists())
            .children(
              actionLabel(
                provider.operationAction === 'list-playlists',
                'Loading playlists…',
                'Choose a playlist',
              ),
            )
        : h.div.class('canvas-playlist-picker').children(
            playlists && playlists.length === 0
              ? h.p.children(
                  'No owned Spotify playlists were found. Create one in Spotify, then refresh.',
                )
              : h.select
                  .attr('aria-label', 'Choose a Spotify playlist')
                  .disabled(!props.spotifyInteractive || provider.busy)
                  .on('change', ({ value }) =>
                    CanvasPlaylistMessage.SelectedTarget({ playlistId: value }),
                  )
                  .children(
                    h.option
                      .attr('value', '')
                      .attr('selected', targetListed ? undefined : '')
                      .children('Choose a playlist'),
                    ...(playlists ?? []).map((playlist) =>
                      h.option
                        .key(playlist.id)
                        .attr('value', playlist.id)
                        .attr('selected', target?.playlistId === playlist.id ? '' : undefined)
                        .children(labels.playlistOption(playlist)),
                    ),
                  ),
            h.button
              .attr('type', 'button')
              .disabled(!props.spotifyInteractive || provider.busy)
              .on('click', CanvasPlaylistMessage.RequestedListPlaylists())
              .children(
                actionLabel(
                  provider.operationAction === 'list-playlists',
                  'Loading playlists…',
                  'Refresh playlists',
                ),
              ),
          )

    const inspectPending =
      target !== null &&
      provider.operationAction === 'inspect-playlist' &&
      provider.target === target.playlistId

    const inspectButton =
      target !== null &&
      !staleTarget &&
      h.button
        .attr('type', 'button')
        .attr('aria-busy', String(inspectPending))
        .disabled(!props.spotifyInteractive || provider.busy)
        .on('click', CanvasPlaylistMessage.RequestedInspect())
        .children(
          actionLabel(
            inspectPending,
            'Checking playlist…',
            currentSnapshot === null ? 'Check playlist' : 'Check again',
          ),
        )

    const sync = (() => {
      if (target === null) return null

      if (journalUnavailable)
        return h.p
          .attr('role', 'alert')
          .class('canvas-playlist-warning')
          .children(
            'Browser storage is unavailable, so playlist updates are disabled until site storage works.',
          )

      if (journalBlocked)
        return h.p
          .attr('role', 'alert')
          .class('canvas-playlist-warning')
          .children(
            'Playlist updates for this Spotify playlist are blocked because a previous update could not be confirmed. Check Spotify before clearing the saved write record.',
          )

      if (locked)
        return h.p
          .attr('role', 'alert')
          .class('canvas-playlist-warning')
          .children(
            'A previous playlist update could not be confirmed. Check the playlist in Spotify before trying again. Playlist updates are locked for this session.',
          )

      if (inspectPending)
        return h.p
          .attr('role', 'status')
          .class('canvas-playlist-hint')
          .children('Checking which selected tracks are missing from this playlist…')

      if (!currentSnapshot || !coverage)
        return h.p
          .class('canvas-playlist-hint')
          .children('Check this playlist to see which selected tracks are missing.')

      if (coverage.selectedCount === 0)
        return h.p
          .class('canvas-playlist-hint')
          .children('Select tracks on the map to compare them with this playlist.')

      const unlinked =
        coverage.unlinkedCount > 0
          ? h.p
              .class('canvas-playlist-hint')
              .children(
                `${labels.tracks(coverage.unlinkedCount)} selected without a Spotify track link cannot be added.`,
              )
          : null

      if (coverage.linkedCount === 0)
        return h.p
          .class('canvas-playlist-hint')
          .children(
            'None of the selected tracks have Spotify track links, so there is nothing to add.',
          )

      if (coverage.missing.length === 0)
        return h.div.children(
          h.p
            .attr('role', 'status')
            .children(
              `All ${labels.tracks(coverage.linkedCount)} selected with Spotify links are already in ${target.name}.`,
            ),
          unlinked,
        )

      return h.div.class('canvas-playlist-sync').children(
        h.p
          .attr('role', 'status')
          .children(
            `${coverage.missing.length} ${
              coverage.missing.length === 1 ? 'track' : 'tracks'
            } missing from ${target.name}:`,
          ),
        h.ul
          .class('canvas-playlist-missing')
          .children(
            ...coverage.missing.map((track) => h.li.key(track.recordingId).children(track.title)),
          ),
        unlinked,
        h.button
          .attr('type', 'button')
          .attr(
            'aria-busy',
            String(
              provider.operationAction === 'append-playlist' &&
                provider.target === target.playlistId,
            ),
          )
          .class('is-primary')
          .disabled(!props.spotifyInteractive || provider.busy)
          .on('click', CanvasPlaylistMessage.RequestedAppend())
          .children(
            actionLabel(
              provider.operationAction === 'append-playlist' &&
                provider.target === target.playlistId,
              `Adding ${labels.tracks(coverage.missing.length)}…`,
              `Add ${labels.tracks(coverage.missing.length)} to playlist`,
            ),
          ),
        h.p
          .class('canvas-playlist-hint')
          .children(
            'Each update re-checks the playlist and appends only missing tracks to the end. Existing tracks and order are not removed or changed. Spotify has no conditional append, so another app adding a track at the same moment can still create a duplicate. Nothing is added until you click.',
          ),
      )
    })()

    const spotifyNotice =
      provider.playlistNotice.length > 0 &&
      h.p
        .attr('role', provider.playlistFailed ? 'alert' : 'status')
        .class(provider.playlistFailed ? 'canvas-playlist-error' : 'canvas-playlist-notice')
        .children(provider.playlistNotice)

    const spotifyBody = (() => {
      if (!props.spotifyInteractive)
        return h.p.class('canvas-playlist-hint').children('Loading Spotify connection…')

      if (statusUnavailable)
        return h.div.class('canvas-playlist-connection').children(
          h.p
            .attr('role', 'alert')
            .children('Spotify is unavailable. You can keep building your local playlist.'),
          h.button
            .attr('type', 'button')
            .disabled(!props.spotifyInteractive || provider.busy)
            .on('click', CanvasPlaylistMessage.RequestedRefreshStatus())
            .children('Retry Spotify'),
          provider.recovery === 'reload' &&
            SpotifyLoadRecovery(h, {
              props: { interactive: props.spotifyInteractive, busy: provider.busy },
            }),
        )

      if (statusLoading)
        return h.p.class('canvas-playlist-hint').children('Checking Spotify connection…')

      if (!connected)
        return h.div.class('canvas-playlist-connection').children(
          h.p.children('Connect Spotify to choose a playlist and add missing tracks.'),
          h.button
            .attr('type', 'button')
            .disabled(!props.spotifyInteractive || provider.busy)
            .on('click', CanvasPlaylistMessage.RequestedConnect())
            .children(
              actionLabel(provider.operationAction === 'connect', 'Connecting…', 'Connect Spotify'),
            ),
          h.p
            .class('canvas-playlist-hint')
            .children(
              'Only playlists you own in Spotify are offered. Collaborative playlists are not offered yet.',
            ),
        )

      const connectedName = status?.name.length
        ? `Connected as ${status.name}.`
        : 'Spotify connected.'

      return h.div
        .class('canvas-playlist-connection')
        .children(
          h.p.children(connectedName),
          picker,
          targetSection,
          inspectButton,
          sync,
          h.p
            .class('canvas-playlist-hint')
            .children(
              'Appending only adds missing tracks. It never removes, replaces or reorders existing playlist tracks.',
            ),
        )
    })()

    const appleUrls = appleSongLinks(props.recordingIds, props.tracks)

    const appleBody = (() => {
      if (chosen.length === 0)
        return h.p
          .class('canvas-playlist-hint')
          .children('Select tracks to export to a new Apple Music playlist.')

      if (appleUrls.length === 0)
        return h.p
          .class('canvas-playlist-hint')
          .children('None of the selected tracks have exact Apple Music song links.')

      return h.div.children(
        h.p
          .class('canvas-playlist-hint')
          .children(
            `${appleUrls.length} of ${labels.tracks(chosen.length)} selected have exact Apple Music song links. Other tracks are skipped.`,
          ),
        ApplePlaylist(h, {
          key: `${props.identity}:${props.contentId}:canvas`,
          props: {
            exportId: props.contentId,
            name: props.title,
            urls: appleUrls,
          },
        }),
      )
    })()

    const appleSection =
      apple?.enabled === true
        ? h.section
            .class('canvas-playlist-section')
            .children(
              h.h3.children('Apple Music playlist'),
              AppleActions(h, { props: { url: '', onboarding: true } }),
              h.p
                .class('canvas-playlist-hint')
                .children(
                  'Apple Music target sync is not available here. This creates a new private playlist from exact Apple song links only.',
                ),
              appleBody,
            )
        : null

    return h.aside
      .class('canvas-playlist')
      .attr('aria-label', 'Saved tracks')
      .attr('hidden', props.open ? undefined : '')
      .children(
        h.div
          .class('canvas-playlist-heading')
          .children(
            h.h2.children('Saved tracks'),
            h.span
              .class('canvas-playlist-count')
              .children(`${chosen.length} of ${labels.tracks(props.tracks.length)}`),
            h.button
              .attr('type', 'button')
              .class('btn btn-quiet')
              .on('click', CanvasPlaylistMessage.RequestedClose())
              .children('Close'),
          ),
        ...local,
        h
          .el('details')
          .attr('class', 'canvas-playlist-section canvas-playlist-provider')
          .children(h.el('summary').children('Export to Spotify'), spotifyBody, spotifyNotice),
        appleSection,
      )
  },
})
