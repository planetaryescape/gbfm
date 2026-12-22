import { GetAllShowsResponse } from '@gbfm/api/shows'

import { getShows } from '@/api/shows'
import { makeCachedAtom } from '@/store/diskCache'

const ShowsCacheSchema = GetAllShowsResponse.fields.data

export const showsAtom = makeCachedAtom('home-shows-v1', ShowsCacheSchema, getShows)
