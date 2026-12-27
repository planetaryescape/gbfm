import { extractLinks } from '@/tweets/draft'
import { tidyText } from '@/tweets/tagText'

export type IncomingShare = {
  readonly text: string
  readonly url: string | null
  readonly title: string | null
  readonly source: string | null
}

const TITLE_MAX_LENGTH = 300

const services: ReadonlyArray<readonly [domain: string, name: string]> = [
  ['bandcamp.com', 'Bandcamp'],
  ['mixcloud.com', 'Mixcloud'],
  ['soundcloud.com', 'SoundCloud'],
  ['spotify.com', 'Spotify'],
  ['music.apple.com', 'Apple Music'],
  ['youtube.com', 'YouTube'],
  ['youtu.be', 'YouTube'],
]

const sourceName = (url: string) => {
  const host = URL.parse(url)?.hostname.toLowerCase()

  if (!host) return null

  return (
    services.find(([domain]) => host === domain || host.endsWith(`.${domain}`))?.[1] ??
    host.replace(/^www\./, '')
  )
}

export const incomingShare = (text: string): IncomingShare => {
  const url = extractLinks(text)[0] ?? null

  const title = extractLinks(text)
    .reduce((remaining, link) => remaining.replaceAll(link, ''), text)
    .split('\n')
    .map(tidyText)
    .find((line) => line.length > 0)

  return {
    text,
    url,
    title: title?.slice(0, TITLE_MAX_LENGTH) ?? null,
    source: url ? sourceName(url) : null,
  }
}
