import { GetEditorialSummariesResponse, GetMicroPostListResponse } from '@gbfm/api/post'
import { Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { getTaggedEditorials, getTaggedTweets, getTags } from '@/api/tags'
import { makeCachedAtom } from '@/store/diskCache'

export const tagsAtom = makeCachedAtom('tags-v1', Schema.Array(Schema.String), getTags)

export const taggedTweetsFamily = Atom.family((tag: string) =>
  makeCachedAtom(
    `tag-tweets-v1-${encodeURIComponent(tag)}`,
    GetMicroPostListResponse.fields.data,
    getTaggedTweets(tag),
  ),
)

export const taggedEditorialsFamily = Atom.family((tag: string) =>
  makeCachedAtom(
    `tag-editorials-v1-${encodeURIComponent(tag)}`,
    GetEditorialSummariesResponse.fields.data,
    getTaggedEditorials(tag),
  ),
)
