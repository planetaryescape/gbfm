import { Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { getShowDetail, ShowDetailSchema } from '@/api/showDetail'
import { makeCachedAtom } from '@/store/diskCache'

const ShowDetailCacheSchema = Schema.NullOr(ShowDetailSchema)

export const showDetailFamily = Atom.family((slug: string) =>
  makeCachedAtom(`show-detail-v1-${slug}`, ShowDetailCacheSchema, getShowDetail(slug)),
)
