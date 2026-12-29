import { Api } from '@gbfm/api/api'
import { spotifyEntityFromUrl } from '@gbfm/spotify'
import { Effect } from 'effect'
import type { HttpClient } from 'effect/http'
import { HttpApiClient } from 'effect/http-api'

import { env } from '@/env'

import { getHttpClient } from './client'
import { libraryRequest } from './libraryRequest'

export type MusicDetails = {
  readonly title: string
  readonly artist: string
  readonly artworkUrl: string | null
}

const lookupUrl = (link: string) => {
  const entity = spotifyEntityFromUrl(link)

  if (!entity) return /^https?:\/\/(?:[\w-]+\.)*bandcamp\.com\//i.test(link) ? link : null

  return entity.kind === 'playlist' ? null : `https://open.spotify.com/${entity.kind}/${entity.id}`
}

const known = (value: string) => (value === 'Unknown Artist' ? '' : value)

/** Only Spotify and Bandcamp answer with real details. Other links get placeholder text. */
export const findMusicDetailsWith = Effect.fn('MusicDetails.find')(function* (
  httpClient: HttpClient.HttpClient,
  baseUrl: string,
  link: string,
) {
  const url = lookupUrl(link)

  if (!url) return null

  const client = yield* HttpApiClient.group(Api, { group: 'spotify', baseUrl, httpClient })

  const track = yield* libraryRequest(
    client.enrichSpotifyTrackFromUrl({ payload: { url: new URL(url) } }),
  )

  const artwork = track.thumbnailUrl?.trim()

  const details: MusicDetails = {
    title: track.title,
    artist: known(track.artist),
    artworkUrl: artwork ? artwork : null,
  }

  return details
})

export const findMusicDetails = (link: string) =>
  getHttpClient.pipe(
    Effect.flatMap((httpClient) => findMusicDetailsWith(httpClient, env.EXPO_PUBLIC_API_URL, link)),
    Effect.orElseSucceed(() => null),
  )
