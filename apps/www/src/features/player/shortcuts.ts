import { Effect, Queue, Stream } from 'effect'

import { PlayerProviderMessage } from './domain'

const SEEK_SECONDS = 10

export const playerShortcut = (key: string) => {
  if (key === ' ') return PlayerProviderMessage.RequestedTogglePlayPause()

  if (key === 'ArrowLeft') return PlayerProviderMessage.RequestedJump({ seconds: -SEEK_SECONDS })

  if (key === 'ArrowRight') return PlayerProviderMessage.RequestedJump({ seconds: SEEK_SECONDS })

  return null
}

const ownsKey = (key: string, target: EventTarget | null) => {
  if (!(target instanceof HTMLElement) || target === document.body) return false

  if (!target.closest('.player-dialog')) return true

  if (target.isContentEditable || target.closest('textarea, select, input:not([type="range"])'))
    return true

  return key !== ' ' && target.closest('input') !== null
}

export const playerShortcuts = Stream.callback<PlayerProviderMessage>((queue) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const keydown = (event: KeyboardEvent) => {
        if (event.defaultPrevented || event.metaKey || event.ctrlKey || event.altKey) return

        if (!document.querySelector('.player-dialog:popover-open')) return

        const message = playerShortcut(event.key)

        if (!message || ownsKey(event.key, event.target)) return

        event.preventDefault()

        if (event.key !== ' ' || !event.repeat) Queue.offerUnsafe(queue, message)
      }

      // Firefox clicks a focused button on space keyup even when keydown was cancelled.
      const keyup = (event: KeyboardEvent) => {
        if (event.key !== ' ' || !document.querySelector('.player-dialog:popover-open')) return

        if (!ownsKey(event.key, event.target)) event.preventDefault()
      }

      if (typeof window !== 'undefined') {
        window.addEventListener('keydown', keydown)
        window.addEventListener('keyup', keyup)
      }

      return { keydown, keyup }
    }),
    ({ keydown, keyup }) =>
      Effect.sync(() => {
        if (typeof window === 'undefined') return
        window.removeEventListener('keydown', keydown)
        window.removeEventListener('keyup', keyup)
      }),
  ),
)
