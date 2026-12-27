import type { AudioResponse } from '@gbfm/api/audio'
import type { QueueTrackType } from '@gbfm/player'

import { tracklistOf } from '@/music/tracklist'

import { isPrivateAudio } from './privateAudio'

export type PlayableAudio = typeof AudioResponse.Type

export const isPrivateTrack = (track: PlayableAudio): boolean =>
  track.draft || isPrivateAudio(track.url)

export const toQueueTrack = (track: PlayableAudio): QueueTrackType => ({
  id: track.id,
  title: track.title,
  slug: track.slug,
  url: track.url,
  thumbnailUrl:
    isPrivateTrack(track) || (track.thumbnailUrl !== null && isPrivateAudio(track.thumbnailUrl))
      ? null
      : track.thumbnailUrl,
  type: track.type,
  creators: track.artists?.length ? track.artists : track.creators,
  tracklist: track.type === 'mix' ? tracklistOf(track) : undefined,
})
