import { GetEditorialSummariesResponse } from '@gbfm/api/post'

import { getEditorialSummaries } from '@/api/editorials'
import { makeCachedAtom } from '@/store/diskCache'

const EditorialsCacheSchema = GetEditorialSummariesResponse.fields.data

export const editorialSummariesAtom = makeCachedAtom(
  'home-editorials-v1',
  EditorialsCacheSchema,
  getEditorialSummaries,
)
