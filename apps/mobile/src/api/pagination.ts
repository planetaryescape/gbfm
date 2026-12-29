import { Data, Effect, Option, Stream } from 'effect'

export type Pagination = {
  readonly total: number
  readonly limit: number
  readonly offset: number
  readonly hasMore: boolean
}

export type Page<Item> = {
  readonly data: ReadonlyArray<Item>
  readonly pagination: Pagination
}

export class IncompletePagination extends Data.TaggedError('IncompletePagination')<{
  readonly offset: number
}> {}

export const everyPage = <Item, E, R>(
  load: (offset: number) => Effect.Effect<Page<Item>, E, R>,
): Effect.Effect<ReadonlyArray<Item>, E | IncompletePagination, R> =>
  Stream.paginate(0, (offset) =>
    Effect.gen(function* () {
      const { data, pagination } = yield* load(offset)

      if (!pagination.hasMore) return [data, Option.none<number>()] as const

      const next = pagination.offset + pagination.limit

      if (
        !Number.isFinite(next) ||
        !Number.isFinite(pagination.limit) ||
        pagination.limit <= 0 ||
        next <= offset
      )
        return yield* new IncompletePagination({ offset })

      return [data, Option.some(next)] as const
    }),
  ).pipe(Stream.runCollect)
