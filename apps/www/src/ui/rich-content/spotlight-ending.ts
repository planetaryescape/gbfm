import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'

export const spotlightEnding = <Message, R = never>(
  h: Html.H<Message>,
  options: {
    readonly closing: ReadonlyArray<View.Content<Message, R>>
    readonly records: View.Content<Message, R>
    readonly again: View.Content<Message, R>
  },
) =>
  h.section
    .class('spotlight-end not-prose')
    .children([
      h.div
        .class('spotlight-end-copy')
        .children([h.h2.children(['Keep listening.']), ...options.closing, options.records]),
      h.aside
        .class('spotlight-end-aside')
        .attr('aria-label', 'Read again')
        .children([options.again]),
    ])
