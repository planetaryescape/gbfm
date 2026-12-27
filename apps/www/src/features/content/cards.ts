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
      const { title, artist } = tracklistDisplayParts(entry)
      const { timestamp, links } = entry

      entries.push({
        title,
        ...(artist && { artist }),
        ...(timestamp !== undefined && { timestamp }),
        ...(links && { links }),
      })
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

export const DraftBadge = <M>(h: Html.H<M>) =>
  h.span
    .class(
      'draft-badge inline-flex h-5 shrink-0 items-center rounded-full border border-highlight/40 bg-highlight/10 px-2 text-[0.625rem] font-bold uppercase leading-none tracking-[0.08em] text-highlight',
    )
    .children('Draft')

export const ContentCards = <M>(h: Html.H<M>, items: ReadonlyArray<ContentItem>) =>
  h.div.class('cards').children(
    items.map((item) => {
      const track = contentTrack(item)

      return h.article
        .key(item.id)
        .class(item.draft ? 'card card-draft' : 'card')
        .children(
          artwork(h, item.imageUrl, '', '(max-width: 1023px) 45vw, 25vw'),
          h.div.class('card-copy').children(
            h.div
              .class('flex flex-wrap items-center gap-x-2 gap-y-1')
              .children(
                item.draft && DraftBadge(h),
                h.a.attr('href', item.href).class('card-title').children(item.title),
              ),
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
