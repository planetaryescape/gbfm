import { GetMicroPostListResponse } from '@gbfm/api/post'
import { Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { getTweetsPage, getTweetScreen } from '@/api/tweets'
import { makeCachedAtom } from '@/store/diskCache'

const TweetsPageCacheSchema = Schema.Struct({
  tweets: GetMicroPostListResponse.fields.data,
  hasMore: Schema.Boolean,
})

export const tweetsAtom = makeCachedAtom(
  'tweets-page-0-v1',
  TweetsPageCacheSchema,
  getTweetsPage(0),
)

export const tweetScreenFamily = Atom.family((slug: string) => Atom.make(getTweetScreen(slug)))
