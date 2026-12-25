import { Effect, Queue, Stream } from 'effect'

export const INLINE_PLAYER = 'data-inline-player'

export const inlinePlayback = <Message>(toMessage: (visible: boolean) => Message) =>
  Stream.callback<Message>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        if (typeof MutationObserver === 'undefined' || typeof document === 'undefined') return null

        const root = document.documentElement

        const report = () => {
          Queue.offerUnsafe(queue, toMessage(root.hasAttribute(INLINE_PLAYER)))
        }

        const observer = new MutationObserver(report)
        observer.observe(root, { attributes: true, attributeFilter: [INLINE_PLAYER] })
        report()

        return observer
      }),
      (observer) => Effect.sync(() => observer?.disconnect()),
    ),
  )
