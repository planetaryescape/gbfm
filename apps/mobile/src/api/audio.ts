import { Effect } from 'effect'

import { getAudioApiClient } from '@/api/client'

export const getFeaturedMix = Effect.gen(function* () {
  const audio = yield* getAudioApiClient

  const result = yield* audio.getAudioByType({
    params: { type: 'mix' },
    query: { limit: 1, offset: 0 },
  })

  return result.data[0] ?? null
})
