import { Data, Effect, Option, Stream } from 'effect'

import { publicApi } from '@/api/client'
import { getTweetTags } from '@/api/tweets'

import { publishedOnly } from './publicContent'

type Page<Item> = {
  readonly data: ReadonlyArray<Item>
  readonly pagination: { readonly hasMore: boolean }
}

class IncompleteTag extends Data.TaggedError('IncompleteTag')<{ readonly offset: number }> {}

export const everyPage = <Item, E, R>(load: (offset: number) => Effect.Effect<Page<Item>, E, R>) =>
  Stream.paginate(0, (offset) =>
    Effect.gen(function* () {
      const { data, pagination } = yield* load(offset)

      if (!pagination.hasMore) return [data, Option.none<number>()] as const

      if (data.length === 0) return yield* new IncompleteTag({ offset })

      return [data, Option.some(offset + data.length)] as const
    }),
  ).pipe(Stream.runCollect)

export const getTaggedTweets = Effect.fn('Tags.tweets')((tag: string) =>
  publicApi.post.pipe(
    Effect.flatMap((post) =>
      everyPage((offset) => post.getMicroPosts({ query: { tag, limit: 50, offset } })),
    ),
    Effect.map(publishedOnly),
  ),
)

export const getTaggedEditorials = Effect.fn('Tags.editorials')((tag: string) =>
  publicApi.post.pipe(
    Effect.flatMap((post) =>
      everyPage((offset) => post.getEditorialSummaries({ query: { tag, limit: 50, offset } })),
    ),
    Effect.map((editorials) => editorials.filter((editorial) => editorial.draft !== true)),
  ),
)

/** Tags that lead to the most kinds of content come first. */
export const rankTags = (sources: ReadonlyArray<ReadonlyArray<string>>): ReadonlyArray<string> => {
  const counts = new Map<string, number>()

  for (const tag of sources.flatMap((source) => [...new Set(source)]))
    counts.set(tag, (counts.get(tag) ?? 0) + 1)

  return [...counts]
    .toSorted(([a, countA], [b, countB]) => countB - countA || a.localeCompare(b))
    .map(([tag]) => tag)
}

export const getTags = Effect.gen(function* () {
  const audio = yield* publicApi.audio
  const post = yield* publicApi.post

  const sources = yield* Effect.all(
    [audio.getAudioTags({ params: { type: 'mix' } }), getTweetTags, post.getEditorialTags()],
    { concurrency: 3 },
  )

  return rankTags(sources)
})
