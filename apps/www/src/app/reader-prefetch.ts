import { Subscription, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { Schema, Stream } from 'effect'

import type { PageDocument } from '../domain/page'
import { concreteSlug, parseCheckpoint } from '../features/reader/location'
import { PublicReaderScreen, PublicReaderScreenArgs } from './public-reader-screen'

export const readerNeighbourPageArgs = (
  page: PageDocument | undefined,
  url: URL,
  realm: string,
  retainedSlugs: ReadonlyArray<string> = [],
): ReadonlyArray<typeof PublicReaderScreenArgs.Type> => {
  if (!page || page.principalKnown !== true) return []
  const source = URL.parse(page.url)
  const slug = concreteSlug(url)

  if (
    source?.origin !== url.origin ||
    `${source.pathname}${source.search}` !== `${url.pathname}${url.search}` ||
    !slug ||
    page.tweet?.post.slug !== slug ||
    !page.neighbours ||
    page.status !== 200 ||
    page.failure !== null ||
    page.tweet.post.draft ||
    page.tweet.root.draft ||
    page.tweet.quote?.draft
  )
    return []

  const slugs = [...new Set([page.neighbours.older, page.neighbours.newer])].flatMap((value) => {
    const target = parseCheckpoint(value)

    return target !== null && target !== slug && !retainedSlugs.includes(target) ? [target] : []
  })

  return slugs.map((slug) => ({ origin: url.origin, realm, slug }))
}

const ReaderNeighbourPrefetchMessage = UiSchema.TaggedEnum({
  StartedReaderPrefetch: {},
})

export const ReaderNeighbourPrefetch = Html.component({
  name: 'ReaderNeighbourPrefetch',
  props: Schema.Struct({ pages: Schema.Array(PublicReaderScreenArgs) }),
  model: Schema.Boolean,
  message: ReaderNeighbourPrefetchMessage,
  restore: false,
  queries: {
    neighbours: {
      queryMany: PublicReaderScreen,
      args: ({ model, props }) => (model ? props.pages : []),
    },
  },
}).make({
  init: () => false,
  subscriptions: ({ model }) => [
    !model &&
      Subscription.make(
        'reader-prefetch-started',
        Stream.succeed(ReaderNeighbourPrefetchMessage.StartedReaderPrefetch()),
      ),
  ],
  update: {
    StartedReaderPrefetch: () => true,
  },
  view: (h) => h.text(''),
})
