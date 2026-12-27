import { HtmlLocator, HtmlScene } from '@effect/ui/html/testing'
import type { QueueTrackType } from '@gbfm/player'
import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { Effect, Schema } from 'effect'
import { expect, it } from 'vitest'

import { initialModel } from '../player/domain'
import { PlayerMessage, PlayerProvider } from '../player/provider'
import { MixNotes } from './mix-notes'
import { annotateMix } from './mix-notes-document'

const mixTrack: QueueTrackType = {
  id: 'mix-gb49',
  slug: 'gb49',
  title: 'gb#49',
  type: 'mix',
  url: 'https://cdn.example/gb49.mp3',
  thumbnailUrl: null,
}

const basePlayer = { ...initialModel, principalId: null, principalKnown: true, returnTo: '/' }

const sections = [
  ...(annotateMix(
    Schema.decodeUnknownSync(RichContentDocument)(
      parseRichContent(
        '06:00 - Quiet one.\n    ::track{url="https://open.spotify.com/track/abc"}\n\n10:00 - Next one.',
      ).document,
    ).blocks,
  ) ?? []),
]

it('plays the mix from a note time and marks the note being heard', () =>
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
              currentTime: 400,
              duration: 3600,
            },
          },
        }

        const scene = yield* HtmlScene.make(MixNotes, { track: mixTrack, sections })
        scene.given(null, {}, [[PlayerProvider, player]])

        const first = HtmlLocator.role('button', { name: 'Play the mix from 06:00' })
        const second = HtmlLocator.role('button', { name: 'Play the mix from 10:00' })

        expect(scene.get(first).attrs?.['aria-current']).toBe('true')
        expect(scene.get(second).attrs?.['aria-current']).toBeUndefined()
        expect(scene.get(HtmlLocator.role('link', { name: /Track on Spotify/ })).attrs?.href).toBe(
          'https://open.spotify.com/track/abc',
        )

        scene
          .click(second)
          .sent(
            PlayerProvider,
            PlayerMessage.RequestedPlayTrackAt({ track: mixTrack, seconds: 600 }),
          )
      }),
    ),
  ))

it('disables note times before the player is ready', () =>
  Effect.runSync(
    Effect.scoped(
      Effect.gen(function* () {
        const scene = yield* HtmlScene.make(MixNotes, { track: mixTrack, sections })
        scene.given(null, {}, [[PlayerProvider, basePlayer]])

        expect(
          scene.get(HtmlLocator.role('button', { name: 'Play the mix from 06:00' })).attrs
            ?.disabled,
        ).toBeDefined()
      }),
    ),
  ))
