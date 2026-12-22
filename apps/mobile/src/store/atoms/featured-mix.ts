import { AudioResponse } from '@gbfm/api/audio'
import { Schema } from 'effect'

import { getFeaturedMix } from '@/api/audio'
import { makeCachedAtom } from '@/store/diskCache'

const FeaturedMixCacheSchema = Schema.NullOr(AudioResponse)

export const featuredMixAtom = makeCachedAtom(
  'home-featured-mix-v1',
  FeaturedMixCacheSchema,
  getFeaturedMix,
)
