import { Mount } from '@effect/ui'
import { Effect, Stream } from 'effect'

import { INLINE_PLAYER } from '../player/inline-playback'

export const ClaimPlayback = Mount.makeStream(
  'ClaimPlayback',
  { args: {} },
  (element: HTMLElement) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const root = element.ownerDocument.documentElement

          if (typeof IntersectionObserver === 'undefined') return null

          const observer = new IntersectionObserver(
            ([entry]) => root.toggleAttribute(INLINE_PLAYER, entry?.isIntersecting),
            { rootMargin: '0px 0px -96px 0px' },
          )

          observer.observe(element)

          return { observer, root }
        }),
        (claim) =>
          Effect.sync(() => {
            claim?.observer.disconnect()
            claim?.root.removeAttribute(INLINE_PLAYER)
          }),
      ),
    ),
)
