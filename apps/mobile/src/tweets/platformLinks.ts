import type { TweetMusic } from '@/api/tweets'

import { tweetLinkUrl } from './tweetContent'

const labels = new Map([
  ['spotify', 'Open in Spotify'],
  ['youtube', 'Open in YouTube'],
  ['youtube_music', 'Open in YT Music'],
  ['apple_music', 'Open in Apple Music'],
  ['bandcamp', 'Open in Bandcamp'],
  ['soundcloud', 'Open in SoundCloud'],
  ['tidal', 'Open in Tidal'],
  ['deezer', 'Open in Deezer'],
  ['amazon_music', 'Open in Amazon Music'],
  ['website', 'Open website'],
])

export type PlatformLink = { readonly label: string; readonly url: string }

export const platformLinks = (links: TweetMusic['links']): ReadonlyArray<PlatformLink> => {
  const byLabel = new Map<string, string>()

  const ordered = [
    ...links.filter(({ platform }) => platform === 'spotify'),
    ...links.filter(({ platform }) => platform !== 'spotify'),
  ]

  for (const { platform, url } of ordered) {
    const label = labels.get(platform) ?? 'Open link'
    const safe = tweetLinkUrl(url)

    if (safe && !byLabel.has(label)) byLabel.set(label, safe)
  }

  return Array.from(byLabel, ([label, url]) => ({ label, url }))
}
