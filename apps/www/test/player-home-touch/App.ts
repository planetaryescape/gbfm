import { Html } from '@effect/ui/html'
import type { QueueTrackType } from '@gbfm/player'
import { Schema } from 'effect'

import { MixProgress, MixTracklist } from '../../src/features/content/mix-player'
import { PlayerControlMessage, PlayerProviderMessage } from '../../src/features/player/domain'
import { PlayerProvider } from '../../src/features/player/provider'
import { Scrubber } from '../../src/features/player/scrubber'

const fixtureMode = new URL(location.href).searchParams.get('mode') ?? 'fullscreen'

const HomeTouchControls = Html.component({
  name: 'HomeTouchControls',
  model: Schema.Null,
  message: PlayerControlMessage,
  reads: { provider: PlayerProvider },
}).make({
  init: () => null,
  update: ($, message) => $.send(PlayerProvider, message),
  view: (h) => {
    const { snapshot, seekPreview, fullscreenOpen } = h.reads.provider

    const track: QueueTrackType = {
      id: 'synthetic-home-touch',
      title: 'Synthetic home touch',
      slug: 'synthetic-home-touch',
      type: 'mix',
      url: new URL('/audio.wav', location.href).href,
      thumbnailUrl: null,
      tracklist: [
        { title: 'Opening', artist: 'Fixture', timestamp: 0 },
        { title: 'Middle', artist: 'Fixture', timestamp: 10 },
        { title: 'Untimed row' },
        { title: 'Closing', artist: 'Fixture', timestamp: 20 },
      ],
    }

    const mixTrack: QueueTrackType =
      fixtureMode === 'mix-inactive'
        ? {
            ...track,
            id: 'other-home-touch',
            slug: 'other-home-touch',
            title: 'Other home touch',
            url: new URL('/other.wav', location.href).href,
            tracklist: [
              { title: 'Other opening', timestamp: 0 },
              { title: 'Other middle', timestamp: 10 },
            ],
          }
        : track

    return h.main.children(
      h.button
        .on('click', PlayerProviderMessage.RequestedToggleFullscreen())
        .children('Open scrubber'),
      h.button
        .on('click', PlayerProviderMessage.SettledFullscreen({ open: true }))
        .children('Settle fullscreen'),
      h.output
        .attr('aria-label', 'Provider transport')
        .children(String(snapshot.transport.currentTime)),
      fixtureMode === 'mix' || fixtureMode === 'mix-inactive'
        ? MixProgress(h, { props: { track: mixTrack } })
        : Scrubber(h, {
            currentTime: seekPreview?.seconds ?? snapshot.transport.currentTime,
            duration: snapshot.transport.duration,
            trackId: snapshot.queue.current?.id ?? 'loading',
            preview: seekPreview,
            isOpen: fullscreenOpen,
          }),
      MixTracklist(h, { props: { track } }),
    )
  },
})

export const HomeTouchApp = Html.component({
  name: 'HomeTouchApp',
  model: Schema.Null,
  message: Schema.Never,
}).make({
  init: () => null,
  update: ($) => $.model,
  view: (h) =>
    PlayerProvider(h, {
      key: 'synthetic-player',
      props: { principalId: null, principalKnown: true, returnTo: '/mixes' },
      view: () => HomeTouchControls(h, {}),
    }),
})
