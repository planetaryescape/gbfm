import type { Html } from '@effect/ui/html'
import type { QueueTracklistEntryType, QueueTrackType } from '@gbfm/player'
import { tracklistDisplayParts } from '@gbfm/rich-content/tracklist'
import { Predicate } from 'effect'

import type { ContentItem } from '../../domain/content-item'
import { artwork } from '../../ui/artwork'
import { PlaybackControls } from './playback-controls'

const extractTracklist = (
  item: ContentItem,
): ReadonlyArray<QueueTracklistEntryType> | undefined => {
  const blocks = item.richContent?.blocks

  if (!blocks) return undefined

  const entries: Array<QueueTracklistEntryType> = []

  for (const block of blocks) {
    if (!Predicate.isTagged(block, 'Tracklist')) continue

    for (const entry of block.tracks) {
      const parts = tracklistDisplayParts(entry)

      if (parts.artist && entry.timestamp !== undefined) {
        entries.push({ title: parts.title, artist: parts.artist, timestamp: entry.timestamp })
      } else if (parts.artist) {
        entries.push({ title: parts.title, artist: parts.artist })
      } else if (entry.timestamp !== undefined) {
        entries.push({ title: parts.title, timestamp: entry.timestamp })
      } else {
        entries.push({ title: parts.title })
      }
    }
  }

  return entries.length > 0 ? entries : undefined
}

export const contentTrack = (item: ContentItem): QueueTrackType | null => {
  if (!item.audioUrl) return null
  const tracklist = extractTracklist(item)

  if (!tracklist) {
    return {
      id: item.id,
      title: item.title,
      url: item.audioUrl,
      slug: item.slug,
      thumbnailUrl: item.imageUrl,
      type: item.audioType ?? 'mix',
      creators: item.creators,
    }
  }

  return {
    id: item.id,
    title: item.title,
    url: item.audioUrl,
    slug: item.slug,
    thumbnailUrl: item.imageUrl,
    type: item.audioType ?? 'mix',
    creators: item.creators,
    tracklist,
  }
}

export const CreatorLinks = <M>(h: Html.H<M>, item: Pick<ContentItem, 'creators'>) =>
  (item.creators ?? []).flatMap((creator, index) => [
    index > 0 ? ', ' : '',
    h.a
      .key(creator.id)
      .attr('href', `/profile/${encodeURIComponent(creator.username ?? creator.id)}`)
      .class('font-semibold text-foreground no-underline hover:text-highlight hover:underline')
      .children(creator.name),
  ])

export const ContentCards = <M>(h: Html.H<M>, items: ReadonlyArray<ContentItem>) =>
  h.div.class('cards').children(
    items.map((item) => {
      const track = contentTrack(item)

      return h.article
        .key(item.id)
        .class('card')
        .children(
          artwork(h, item.imageUrl, '', '(max-width: 1023px) 45vw, 25vw'),
          h.div.class('card-copy').children(
            h.a.attr('href', item.href).class('card-title').children(item.title),
            item.draft && h.span.class('profile-draft').children('Draft'),
            item.meta && h.small.children(item.meta),
            item.description && h.p.children(item.description),
            track &&
              PlaybackControls(h, {
                key: item.id,
                props: { track, compact: true, toggleCurrent: false },
              }),
          ),
        )
    }),
  )
