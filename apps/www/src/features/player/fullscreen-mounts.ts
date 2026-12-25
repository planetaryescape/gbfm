import { Component, Mount } from '@effect/ui'
import { Effect, Schema, Stream } from 'effect'

const revealRow = (list: HTMLElement, index: number, behavior: ScrollBehavior) => {
  const row = list.children[index]

  if (!(row instanceof HTMLElement)) return

  list.scrollTo({
    top: row.offsetTop - (list.clientHeight - row.offsetHeight) / 2,
    behavior,
  })
}

const matchesMedia = (element: HTMLElement, query: string) =>
  element.ownerDocument.defaultView?.matchMedia(query).matches === true

const isBrowsing = (list: HTMLElement) =>
  matchesMedia(list, '(hover: hover)') && list.matches(':hover')

/** Opens the list on the playing row, then follows playback unless the pointer is on the list. */
export const FollowActiveTrack = Mount.make(
  'FollowActiveTrack',
  { args: { activeIndex: Schema.NullOr(Schema.Number), open: Schema.Boolean } },
  (list: HTMLElement, _, changes) =>
    Effect.suspend(() => {
      let wasOpen = false

      return Stream.runForEach(changes, ({ activeIndex, open }) =>
        Effect.sync(() => {
          const opening = open && !wasOpen
          wasOpen = open

          if (!open || activeIndex === null) return

          if (opening) revealRow(list, activeIndex, 'instant')
          else if (!isBrowsing(list))
            revealRow(
              list,
              activeIndex,
              matchesMedia(list, '(prefers-reduced-motion: reduce)') ? 'instant' : 'smooth',
            )
        }),
      )
    }).pipe(Effect.as(Component.noop)),
)

/** Closing makes the panel inert, which would otherwise drop keyboard focus onto the document. */
export const RestoreTracklistToggleFocus = Mount.make(
  'RestoreTracklistToggleFocus',
  { args: { open: Schema.Boolean } },
  (toggle: HTMLButtonElement, _, changes) =>
    Effect.suspend(() => {
      let wasOpen = false

      return Stream.runForEach(changes, ({ open }) =>
        Effect.sync(() => {
          const closing = wasOpen && !open
          wasOpen = open

          if (!closing) return
          const document = toggle.ownerDocument
          const focused = document.activeElement
          const panel = document.getElementById('player-tracklist')

          if (focused === null || focused === document.body || panel?.contains(focused))
            toggle.focus({ preventScroll: true })
        }),
      )
    }).pipe(Effect.as(Component.noop)),
)
