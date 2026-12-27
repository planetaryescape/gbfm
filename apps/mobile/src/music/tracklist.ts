import type { RichContentDocument } from '@gbfm/rich-content/schema'
import {
  parseTracklistEntry,
  tracklistDisplayParts,
  type TracklistEntryValue,
} from '@gbfm/rich-content/tracklist'
import { Predicate } from 'effect'

type TracklistSource = {
  readonly content: string
  readonly richContent?: RichContentDocument | undefined
}

const TRACKLIST_BLOCK = /^:::tracklist[^\n]*\n([\s\S]*?)^:::\s*$/gm

const LIST_ITEM = /^\s*(?:[-*+]|\d+[.)])\s+(.+)$/

const MARKDOWN_LINK = /\[((?:[^[\]]|\[[^[\]]*\])*)\]\([^)\s]*\)/g

const parseSourceTracklist = (content: string): ReadonlyArray<TracklistEntryValue> =>
  [...content.replaceAll('\r\n', '\n').matchAll(TRACKLIST_BLOCK)].flatMap((block) =>
    (block[1] ?? '').split('\n').flatMap((line) => {
      const item = LIST_ITEM.exec(line)?.[1]

      return item ? [parseTracklistEntry(item.replace(MARKDOWN_LINK, '$1'))] : []
    }),
  )

export const tracklistOf = (mix: TracklistSource): ReadonlyArray<TracklistEntryValue> =>
  mix.richContent
    ? mix.richContent.blocks.flatMap((block) =>
        Predicate.isTagged(block, 'Tracklist') ? block.tracks : [],
      )
    : parseSourceTracklist(mix.content)

export const artistSummary = (
  tracks: ReadonlyArray<TracklistEntryValue>,
  limit = 2,
): string | null => {
  const artists = new Map<string, string>()

  for (const track of tracks) {
    const artist = tracklistDisplayParts(track).artist

    if (artist && !artists.has(artist.toLowerCase())) artists.set(artist.toLowerCase(), artist)

    if (artists.size === limit) break
  }

  return artists.size > 0 ? [...artists.values()].join(', ') : null
}
