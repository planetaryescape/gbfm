import type { TracklistEntryValue } from '@gbfm/rich-content/tracklist'
import { Data, Option, Predicate } from 'effect'
import { AsyncResult } from 'effect/reactivity'

import { tracklistOf } from '@/music/tracklist'

export type MixTracks =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Ready'; readonly tracks: ReadonlyArray<TracklistEntryValue> }
  | { readonly _tag: 'Missing' }
  | { readonly _tag: 'Unavailable' }

export const MixTracks = Data.taggedEnum<MixTracks>()

type Detail = Parameters<typeof tracklistOf>[0]

/** The queue remembers a tracklist, so it can stand in while the server's copy loads or fails. */
export const mixTracksFrom = <Failure extends { readonly _tag: string }>(
  remembered: ReadonlyArray<TracklistEntryValue> | undefined,
  detail: AsyncResult.AsyncResult<Detail | null, Failure>,
): MixTracks => {
  if (AsyncResult.isSuccess(detail))
    return MixTracks.Ready({ tracks: detail.value ? tracklistOf(detail.value) : [] })

  const waiting = AsyncResult.isInitial(detail) || AsyncResult.isWaiting(detail)

  const missing = Option.exists(AsyncResult.error(detail), (error) =>
    Predicate.isTagged(error, 'NotFound'),
  )

  if (missing && !waiting) return MixTracks.Missing()

  if (remembered?.length) return MixTracks.Ready({ tracks: remembered })

  return waiting ? MixTracks.Loading() : MixTracks.Unavailable()
}

export const listedTracks = (tracks: MixTracks): ReadonlyArray<TracklistEntryValue> =>
  MixTracks.$is('Ready')(tracks) ? tracks.tracks : []

export const canOpenTracklist = (tracks: MixTracks): boolean =>
  MixTracks.$match(tracks, {
    Loading: () => false,
    Ready: ({ tracks }) => tracks.length > 0,
    Missing: () => true,
    Unavailable: () => true,
  })
