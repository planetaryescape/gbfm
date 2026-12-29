import { GetEditorialSummariesResponse } from '@gbfm/api/post'

import { getEditorials } from '@/api/editorialList'
import { makeCachedAtom } from '@/store/diskCache'

export const editorialListAtom = makeCachedAtom(
  'editorials-v1',
  GetEditorialSummariesResponse.fields.data,
  getEditorials,
)
