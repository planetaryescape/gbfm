import type { RichContentBlock } from '@gbfm/rich-content/schema'
import {
  headingText,
  type SpotlightChapter,
  type SpotlightStep,
} from '@gbfm/rich-content/spotlight'
import { Predicate } from 'effect'

import { isSharedDefaultCover } from '@/music/artwork'
import { musicIn, soleMusic } from '@/tweets/postMusic'

export type PagePicture = { readonly uri: string; readonly alt: string }

const openingPicture = (block: RichContentBlock | undefined): PagePicture | null => {
  if (!Predicate.isTagged(block, 'Paragraph') || block.children.length !== 1) return null

  const [only] = block.children

  return Predicate.isTagged(only, 'Image') ? { uri: only.src, alt: only.alt } : null
}

export const editorialPage = ({
  lead = [],
  blocks,
  cover = null,
}: {
  readonly lead?: ReadonlyArray<RichContentBlock>
  readonly blocks: ReadonlyArray<RichContentBlock>
  readonly cover?: string | null
}) => {
  const leadPicture = openingPicture(lead[0])
  const opening = leadPicture ?? openingPicture(blocks[0])
  const pageLead = leadPicture ? lead.slice(1) : lead
  const body = !leadPicture && opening ? blocks.slice(1) : blocks
  const leadMusic = musicIn(pageLead)
  const sole = leadMusic.length === 0 ? soleMusic(body) : null
  const music = sole ? [sole.embed] : [...leadMusic, ...musicIn(body)]
  const record = music.find((item) => item.music.imageUrl)?.music

  const picture =
    opening ??
    (cover && !isSharedDefaultCover(cover) ? { uri: cover, alt: '' } : null) ??
    (record?.imageUrl ? { uri: record.imageUrl, alt: `Artwork for ${record.title}` } : null)

  return { picture, music, lead: pageLead, blocks: sole ? sole.blocks : body }
}

export const pageLabel = ({
  title,
  steps,
  chapters,
  index,
}: {
  readonly title: string
  readonly steps: ReadonlyArray<SpotlightStep>
  readonly chapters: ReadonlyArray<SpotlightChapter>
  readonly index: number
}) => {
  const step = steps[index]
  const pages = steps.filter(({ kind }) => kind === 'moment' || kind === 'chapter').length
  const position = `${title}, ${index} of ${pages}`

  if (step?.kind === 'moment') {
    const chapter = chapters[step.chapter]
    const heading = chapter ? headingText(chapter.heading) : ''

    return {
      position,
      chapter: heading,
      announcement: `${heading}, entry ${step.position + 1} of ${chapter?.moments.length ?? 0}: ${headingText(step.value.heading)}`,
    }
  }

  if (step?.kind === 'chapter')
    return {
      position,
      chapter: null,
      announcement: `Chapter ${step.chapter + 1} of ${chapters.length}: ${headingText(step.value.heading)}`,
    }

  return {
    position: null,
    chapter: null,
    announcement: step?.kind === 'end' ? 'End of article' : 'Introduction',
  }
}
