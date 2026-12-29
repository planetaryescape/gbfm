import { Deferred, Effect, Fiber } from 'effect'
import { expect, test } from 'vitest'

import { everyPage } from './pagination'
import { rankTags } from './tags'

test('tags found in more kinds of content come first, then by name', () => {
  expect(
    rankTags([
      ['drywall', 'ambient', 'ambient'],
      ['techno', 'ambient'],
      ['techno', 'ambient', 'club'],
    ]),
  ).toEqual(['ambient', 'techno', 'club', 'drywall'])
})

test('reads every page by reported offset and limit, including empty pages', async () => {
  const pages = new Map([
    [0, { data: ['a'], pagination: { total: 4, limit: 2, offset: 0, hasMore: true } }],
    [2, { data: [], pagination: { total: 4, limit: 2, offset: 2, hasMore: true } }],
    [4, { data: ['b', 'c'], pagination: { total: 4, limit: 2, offset: 4, hasMore: false } }],
  ])

  const offsets: Array<number> = []

  const result = await Effect.runPromise(
    everyPage((offset) => {
      offsets.push(offset)

      return Effect.succeed(
        pages.get(offset) ?? {
          data: [],
          pagination: { total: 4, limit: 2, offset, hasMore: false },
        },
      )
    }),
  )

  expect(result).toEqual(['a', 'b', 'c'])
  expect(offsets).toEqual([0, 2, 4])
})

test('fails when a malformed page does not advance the offset', async () => {
  const stuck = everyPage((offset) =>
    Effect.succeed({
      data: offset === 0 ? ['a'] : [],
      pagination: { total: 2, limit: 2, offset: 0, hasMore: true },
    }),
  )

  expect(await Effect.runPromise(Effect.isFailure(stuck))).toBe(true)
})

test('interrupting a paged collection aborts the page in flight', async () => {
  const aborted = await Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const started = yield* Deferred.make<AbortSignal>()

        const pages = everyPage((offset) => {
          if (offset === 0)
            return Effect.succeed({
              data: ['a'],
              pagination: { total: 2, limit: 1, offset: 0, hasMore: true },
            })

          return Effect.promise((signal) => {
            Deferred.doneUnsafe(started, Effect.succeed(signal))

            return new Promise<never>(() => {})
          })
        })

        const fiber = yield* pages.pipe(Effect.forkScoped)
        const pageSignal = yield* Deferred.await(started)
        yield* Fiber.interrupt(fiber)

        return pageSignal.aborted
      }),
    ),
  )

  expect(aborted).toBe(true)
})
