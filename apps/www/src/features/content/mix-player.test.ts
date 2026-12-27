import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import { Locator } from '@effect/ui/testing'
import type { QueueTrackType } from '@gbfm/player'
import { Effect } from 'effect'
import { expect, it } from 'vitest'

import { initialModel } from '../player/domain'
import { FollowActiveTrack } from '../player/fullscreen-mounts'
import { PlayerMessage, PlayerProvider } from '../player/provider'
import { TouchScrubber } from '../player/scrubber'
import { ClaimPlayback } from './mix-mounts'
import { MixProgress, MixTracklist } from './mix-player'

const mixTrack: QueueTrackType = {
  id: 'mix-gb55',
  slug: 'gb55',
  title: 'gb#55',
  type: 'mix',
  url: 'https://cdn.example/gb55.mp3',
  thumbnailUrl: null,
  tracklist: [
    { title: 'Opening', timestamp: 0 },
    { title: 'Calimance (Delay Mix)', artist: 'Skee Mask' },
    { title: "Robin's Windmill", artist: 'DgoHn', timestamp: 2872 },
    { title: 'Ozone', artist: 'Skee Mask', timestamp: 3096 },
  ],
}

const basePlayer = { ...initialModel, principalId: null, principalKnown: true, returnTo: '/' }

const playerAt = (currentTime: number, initialized = true) => ({
  ...basePlayer,
  snapshot: {
    ...initialModel.snapshot,
    queue: { tracks: [mixTrack], current: mixTrack, currentIndex: 0 },
    transport: {
      ...initialModel.snapshot.transport,
      isInitialized: initialized,
      isLoaded: initialized,
      duration: 4080,
      currentTime,
    },
  },
})

it('highlights the saved-marker row at the current position and clicks the exact saved timestamp', () =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(MixTracklist, { track: mixTrack })
        scene.given(null, {}, [[PlayerProvider, playerAt(2894)]])
        scene.expectMount(FollowActiveTrack({ activeIndex: 2, open: true }))

        expect(scene.all(HtmlLocator.role('button'))).toHaveLength(3)
        const robin = HtmlLocator.role('button', { name: /Robin's Windmill.*47:52/ })
        const ozone = HtmlLocator.role('button', { name: /Ozone.*51:36/ })
        expect(scene.get(robin).attrs?.['aria-current']).toBe('true')
        expect(scene.get(ozone).attrs?.['aria-current']).toBeUndefined()
        expect(scene.all(Locator.attr('data-active', '')).length).toBe(1)
        expect(scene.all(Locator.text('Calimance (Delay Mix)')).length).toBe(1)

        scene
          .click(ozone)
          .sent(
            PlayerProvider,
            PlayerMessage.RequestedPlayTrackAt({ track: mixTrack, seconds: 3096 }),
          )
      }),
    ),
  ))

it('leaves untimestamped rows non-interactive and disables timestamp jumps before initialization', () =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(MixTracklist, { track: mixTrack })
        scene.given(null, {}, [[PlayerProvider, playerAt(0, false)]])
        scene.expectMount(FollowActiveTrack({ activeIndex: 0, open: true }))
        expect(scene.all(HtmlLocator.role('button'))).toHaveLength(3)
        expect(
          scene.get(HtmlLocator.role('button', { name: /Opening.*00:00/ })).attrs?.disabled,
        ).toBeDefined()
      }),
    ),
  ))

it('renders the mix-page touch seek preview at the previewed time and saved chapter', () =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(MixProgress, { track: mixTrack })
        scene.given(null, {}, [
          [
            PlayerProvider,
            {
              ...playerAt(2894),
              seekPreview: {
                seconds: 3096,
                fine: false,
                referenceSeconds: 2894,
                pointerRatio: 0.75,
              },
            },
          ],
        ])
        scene.expectMount(ClaimPlayback())

        expect(scene.all(Locator.text('Ozone')).length).toBeGreaterThan(0)
        expect(scene.all(Locator.text('Skee Mask')).length).toBeGreaterThan(0)
        expect(scene.all(Locator.text('-16:24')).length).toBeGreaterThan(0)
      }),
    ),
  ))

it('renders the touch seek rail at the previewed time with saved-marker chapter context', () =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(TouchScrubber, {
          currentTime: 2894,
          duration: 4080,
          trackId: mixTrack.id,
          preview: { seconds: 3096, fine: false, referenceSeconds: 2894, pointerRatio: 0.75 },
          tracklist: mixTrack.tracklist,
          active: false,
        })

        const input = scene.get(Locator.tag('input'))
        expect(input.attrs?.type).toBe('range')
        expect(input.attrs?.disabled).toBeUndefined()
        expect(input.attrs?.['aria-label']).toBe('Playback position')
        expect(input.attrs?.['aria-valuetext']).toContain('0:51:36 of 1:08:00')
        expect(input.attrs?.['aria-valuetext']).toContain('Ozone by Skee Mask')
        expect(input.props?.value).toBe('3096')
        expect(scene.all(Locator.text('Ozone')).length).toBeGreaterThan(0)
        expect(scene.all(Locator.text(' / 1:08:00')).length).toBeGreaterThan(0)
        expect(scene.all(Locator.text('+0:03:22')).length).toBeGreaterThan(0)
      }),
    ),
  ))
