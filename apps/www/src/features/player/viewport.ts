import { Effect, Queue, Stream } from 'effect'

export const viewport = <Message>(toMessage: (size: { sm: boolean; lg: boolean }) => Message) =>
  Stream.callback<Message>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        if (!('matchMedia' in globalThis)) return null

        const sm = window.matchMedia('(min-width: 40rem)')
        const lg = window.matchMedia('(min-width: 64rem)')

        const report = () => {
          Queue.offerUnsafe(queue, toMessage({ sm: sm.matches, lg: lg.matches }))
        }

        sm.addEventListener('change', report)
        lg.addEventListener('change', report)
        report()

        return { sm, lg, report }
      }),
      (media) =>
        Effect.sync(() => {
          media?.sm.removeEventListener('change', media.report)
          media?.lg.removeEventListener('change', media.report)
        }),
    ),
  )
