import { Data, Effect, Option, Stream, type Redacted } from 'effect'

import { getAudioApiClient, signedInApi, type AudioApiClient } from '@/api/client'

import { publishedOnly } from './publicContent'

export const getFeaturedMix = Effect.gen(function* () {
  const audio = yield* getAudioApiClient

  const result = yield* audio.getAudioByType({
    params: { type: 'mix' },
    query: { limit: 10, offset: 0 },
  })

  return publishedOnly(result.data)[0] ?? null
})

export const getVisibleFeaturedMix = Effect.fn('Audio.getVisibleFeaturedMix')(function* (
  sessionToken: Redacted.Redacted,
) {
  const audio = yield* signedInApi('audio', sessionToken)

  const result = yield* audio.getAudioByType({
    params: { type: 'mix' },
    query: { limit: 1, offset: 0 },
  })

  return result.data[0] ?? null
})

class IncompleteMixes extends Data.TaggedError('IncompleteMixes')<{ readonly offset: number }> {}

export const loadAllMixes = Effect.fn('Audio.loadAllMixes')(
  (audio: Pick<AudioApiClient, 'getAudioByType'>) =>
    Stream.paginate(0, (offset) =>
      Effect.gen(function* () {
        const { data, pagination } = yield* audio.getAudioByType({
          params: { type: 'mix' },
          query: { limit: 100, offset },
        })

        if (!pagination.hasMore) {
          const page: readonly [typeof data, Option.Option<number>] = [data, Option.none()]

          return page
        }

        if (data.length === 0 || offset + data.length >= 10_000)
          return yield* new IncompleteMixes({ offset })

        const page: readonly [typeof data, Option.Option<number>] = [
          data,
          Option.some(offset + data.length),
        ]

        return page
      }),
    ).pipe(Stream.runCollect),
)

export const getMixes = getAudioApiClient.pipe(
  Effect.flatMap(loadAllMixes),
  Effect.map(publishedOnly),
)

export const loadDraftMixes = Effect.fn('Audio.loadDraftMixes')(
  (audio: Pick<AudioApiClient, 'getAudioByType'>) =>
    loadAllMixes(audio).pipe(Effect.map((items) => items.filter((mix) => mix.draft))),
)

export const getVisibleDraftMixes = Effect.fn('Audio.getVisibleDraftMixes')(function* (
  sessionToken: Redacted.Redacted,
) {
  const audio = yield* signedInApi('audio', sessionToken)

  return yield* loadDraftMixes(audio)
})
