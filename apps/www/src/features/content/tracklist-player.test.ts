import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import type { QueueTrackType } from '@gbfm/player'
import { Effect } from 'effect'
import { expect, it } from 'vitest'

import { initialModel } from '../player/domain'
import { PlayerMessage, PlayerProvider } from '../player/provider'
import { TracklistPlayer } from './tracklist-player'

const mixTrack: QueueTrackType = {
  id: 'mix-gb67',
  slug: 'gb67',
  title: 'gb#67',
  type: 'mix',
  url: 'https://cdn.example/gb67.mp3',
  thumbnailUrl: null,
}

const basePlayer = { ...initialModel, principalId: null, principalKnown: true, returnTo: '/' }

const tracks = [
  { artist: 'Halftribe', title: 'Intro', timestamp: 0 },
  { artist: 'Purelink', title: 'Kite Scene', timestamp: 121 },
  { title: 'Plain untimestamped track' },
  { title: 'Dario Zenker\tThe Tease', timestamp: 3622 },
]

it('sends RequestedPlayTrackAt when clicking a timestamped track and highlights the active row', () =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const player = {
          ...basePlayer,
          snapshot: {
            ...initialModel.snapshot,
            queue: { tracks: [mixTrack], current: mixTrack, currentIndex: 0 },
            transport: {
              ...initialModel.snapshot.transport,
              isInitialized: true,
              isLoaded: true,
              isPlaying: true,
              currentTime: 200,
              duration: 3840,
            },
          },
        }

        const scene = yield* HtmlScene.make(TracklistPlayer, { track: mixTrack, tracks })
        scene.given({}, {}, [[PlayerProvider, player]])

        const second = scene.get(
          HtmlLocator.role('button', { name: /Kite Scene by Purelink.*02:01/ }),
        )

        expect(second.attrs?.['aria-current']).toBe('true')
        expect(second.attrs?.disabled).toBeUndefined()

        const lastLocator = HtmlLocator.role('button', {
          name: /The Tease by Dario Zenker.*1:00:22/,
        })

        const last = scene.get(lastLocator)
        expect(last.attrs?.['aria-current']).toBeUndefined()

        // Untimestamped rows stay static text rather than buttons.
        expect(scene.all(HtmlLocator.role('button'))).toHaveLength(3)

        scene
          .click(lastLocator)
          .sent(
            PlayerProvider,
            PlayerMessage.RequestedPlayTrackAt({ track: mixTrack, seconds: 3622 }),
          )
      }),
    ),
  ))

it('disables timestamp jump buttons before the player runtime initializes', () =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(TracklistPlayer, { track: mixTrack, tracks })
        scene.given({}, {}, [[PlayerProvider, basePlayer]])

        const firstLocator = HtmlLocator.role('button', { name: /Intro by Halftribe.*00:00/ })
        const first = scene.get(firstLocator)
        expect(first.attrs?.disabled).toBeDefined()
        expect(() => scene.click(firstLocator)).toThrow(/disabled/)
      }),
    ),
  ))
