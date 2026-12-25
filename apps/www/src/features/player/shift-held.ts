import { Effect, Queue, Stream } from 'effect'

export const shiftHeld = <Message>(toMessage: (held: boolean) => Message) =>
  Stream.callback<Message>((queue) =>
    Effect.acquireRelease(
      Effect.sync(() => {
        const change = (event: KeyboardEvent) => {
          if (event.key === 'Shift' && !event.repeat)
            Queue.offerUnsafe(queue, toMessage(event.type === 'keydown'))
        }

        const release = () => {
          Queue.offerUnsafe(queue, toMessage(false))
        }

        if (typeof window !== 'undefined') {
          window.addEventListener('keydown', change)
          window.addEventListener('keyup', change)
          window.addEventListener('blur', release)
        }

        return { change, release }
      }),
      ({ change, release }) =>
        Effect.sync(() => {
          if (typeof window === 'undefined') return
          window.removeEventListener('keydown', change)
          window.removeEventListener('keyup', change)
          window.removeEventListener('blur', release)
        }),
    ),
  )
