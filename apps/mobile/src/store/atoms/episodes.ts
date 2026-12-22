import { GetShowEpisodesResponse } from '@gbfm/api/shows'
import * as Atom from 'effect/reactivity/Atom'

import { getShowEpisodes } from '@/api/shows'
import { makeCachedAtom } from '@/store/diskCache'

const EpisodesCacheSchema = GetShowEpisodesResponse.fields.data

export const episodesFamily = Atom.family((slug: string) =>
  makeCachedAtom(`show-episodes-v1-${slug}`, EpisodesCacheSchema, getShowEpisodes(slug)),
)
