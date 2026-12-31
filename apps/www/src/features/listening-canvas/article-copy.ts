import type {
  RichContentBlock,
  RichContentDocument,
  RichContentInline,
} from '@gbfm/rich-content/schema'
import { Predicate } from 'effect'

import type { CanvasLink, CanvasProse } from './contracts'

const PROTOTYPE_CHAPTER = 'The walk'

export interface ArticleCopy {
  readonly intro: ReadonlyArray<CanvasProse>
  readonly notes: ReadonlyMap<string, ReadonlyArray<CanvasProse>>
}

const plain = (items: ReadonlyArray<RichContentInline>): string =>
  items
    .map((item) => {
      if ('value' in item) return item.value

      if ('children' in item) return plain(item.children)

      return Predicate.isTagged(item, 'Break') ? ' ' : ''
    })
    .join('')

const pieces = (items: ReadonlyArray<RichContentInline>): ReadonlyArray<string | CanvasLink> =>
  items.flatMap((item): ReadonlyArray<string | CanvasLink> => {
    if (Predicate.isTagged(item, 'Link')) return [{ text: plain(item.children), href: item.href }]

    return 'children' in item ? pieces(item.children) : [plain([item])]
  })

const proseOf = (block: RichContentBlock): ReadonlyArray<CanvasProse> => {
  if (Predicate.isTagged(block, 'Paragraph')) return [pieces(block.children)]

  return Predicate.isTagged(block, 'Quote') ? block.children.flatMap(proseOf) : []
}

const trackIds = (block: RichContentBlock): ReadonlyArray<string> => {
  if (Predicate.isTagged(block, 'CardGroup')) return block.children.flatMap(trackIds)

  return Predicate.isTagged(block, 'MusicEmbed') &&
    block.music.entityType === 'track' &&
    block.music.entityId !== null
    ? [block.music.entityId]
    : []
}

export const articleCopy = (document: RichContentDocument | undefined): ArticleCopy => {
  const intro: Array<CanvasProse> = []
  const notes = new Map<string, ReadonlyArray<CanvasProse>>()
  let chapter: Array<CanvasProse> = intro
  let section: Array<CanvasProse> = intro
  let ids: Array<string> = []

  const finish = () => {
    for (const id of ids) {
      const copy = section.length > 0 ? section : chapter

      if (copy.length > 0 && !notes.has(id)) notes.set(id, copy)
    }

    ids = []
  }

  for (const block of document?.blocks ?? []) {
    if (Predicate.isTagged(block, 'Heading')) {
      finish()

      if (block.level <= 2) {
        if (plain(block.children) === PROTOTYPE_CHAPTER) break
        chapter = []
        section = chapter
      } else section = []

      continue
    }

    section.push(...proseOf(block))
    ids.push(...trackIds(block))
  }

  finish()

  return { intro, notes }
}
