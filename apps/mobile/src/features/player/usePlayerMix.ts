import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { tracklistDisplayParts } from '@gbfm/rich-content/tracklist'
import { AsyncResult } from 'effect/reactivity'
import { useMemo } from 'react'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { creatorNames } from '@/music/mixSummary'
import { parseMixTitle } from '@/music/mixTitle'
import { useMixDetailAtom } from '@/store/atoms/audio-detail'
import { showsAtom } from '@/store/atoms/shows'

import { listedTracks, mixTracksFrom } from './mixTracks'
import { currentTrackIndex, nextTrackIndex } from './trackSkip'

export function usePlayerMix() {
  const { track, isPrivate: isPrivateTrack, currentTime, queue } = useNowPlaying()
  const detailAtom = useMixDetailAtom(track)
  const result = useAtomValue(detailAtom)
  const retry = useAtomRefresh(detailAtom)
  const shows = useAtomValue(showsAtom)
  const mixTracks = useMemo(() => mixTracksFrom(track?.tracklist, result), [result, track])

  if (!track) return null

  const detail = AsyncResult.isSuccess(result) ? result.value : null
  const isPrivate = isPrivateTrack || detail?.draft === true
  const tracks = listedTracks(mixTracks)
  const currentIndex = currentTrackIndex(tracks, currentTime)
  const nextIndex = nextTrackIndex(tracks, currentTime)
  const current = currentIndex === null ? undefined : tracks[currentIndex]
  const next = nextIndex === null ? undefined : tracks[nextIndex]
  const queued = queue.tracks[queue.currentIndex + 1]
  const mixTitle = parseMixTitle(track.title).title
  const playing = current ? tracklistDisplayParts(current) : null

  const show =
    detail?.show && AsyncResult.isSuccess(shows)
      ? shows.value.find((item) => item.slug === detail.show?.slug)
      : undefined

  return {
    track,
    detail,
    isPrivate,
    mixTitle,
    mixTracks,
    tracks,
    currentIndex,
    title: playing?.title ?? mixTitle,
    artist: playing ? (playing.artist ?? null) : creatorNames({ creators: track.creators }),
    nextTitle: next
      ? tracklistDisplayParts(next).title
      : queued
        ? parseMixTitle(queued.title).title
        : null,
    artwork: {
      slug: track.slug,
      thumbnailUrl: track.thumbnailUrl,
      showThumbnailUrl: isPrivate ? null : show?.thumbnailUrl,
      draft: isPrivate,
    },
    retry,
  }
}

export type PlayerMix = NonNullable<ReturnType<typeof usePlayerMix>>
