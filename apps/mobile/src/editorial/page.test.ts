import type { RichContentBlock } from '@gbfm/rich-content/schema'
import { spotlightSteps, spotlightStructure } from '@gbfm/rich-content/spotlight'
import { Data } from 'effect'
import { expect, test } from 'vitest'

import { editorialPage, pageLabel } from './page'

const Blocks = Data.taggedEnum<RichContentBlock>()

const Inlines =
  Data.taggedEnum<Extract<RichContentBlock, { readonly _tag: 'Paragraph' }>['children'][number]>()

const picture = Blocks.Paragraph({
  children: [
    Inlines.Image({ src: 'https://example.com/portrait.jpg', alt: 'Portrait', title: null }),
  ],
})

const text = Blocks.Paragraph({ children: [Inlines.Text({ value: 'Listening.' })] })

test('an opening picture leads the page once and keeps the remaining lead before its body', () => {
  expect(
    editorialPage({
      lead: [picture, text],
      blocks: [text],
      cover: 'https://example.com/cover.jpg',
    }),
  ).toEqual({
    picture: { uri: 'https://example.com/portrait.jpg', alt: 'Portrait' },
    music: [],
    lead: [text],
    blocks: [text],
  })
  expect(editorialPage({ blocks: [picture, text] })).toMatchObject({
    picture: { uri: 'https://example.com/portrait.jpg' },
    blocks: [text],
  })
})

test('a mixed image paragraph stays intact and a shared default is not used as the hero', () => {
  const mixed = Blocks.Paragraph({
    children: [Inlines.Text({ value: 'Before' }), ...picture.children],
  })

  expect(
    editorialPage({ blocks: [mixed], cover: 'https://example.com/gb-default.jpg' }),
  ).toMatchObject({
    picture: null,
    blocks: [mixed],
  })
})

test('page positions count content across chapters while announcements keep the chapter context', () => {
  const heading = (value: string, level: 2 | 3): RichContentBlock =>
    Blocks.Heading({
      level,
      children: [Inlines.Text({ value })],
    })

  const structure = spotlightStructure([
    heading('First chapter', 2),
    heading('First entry', 3),
    text,
    heading('Second entry', 3),
    text,
    heading('Second chapter', 2),
    text,
  ])

  const steps = spotlightSteps(structure)

  const label = (index: number) =>
    pageLabel({ title: 'Listening notes', steps, chapters: structure.chapters, index })

  expect(label(0)).toMatchObject({ position: null, announcement: 'Introduction' })
  expect(label(2)).toMatchObject({
    position: 'Listening notes, 2 of 3',
    announcement: 'First chapter, entry 2 of 2: Second entry',
  })
  expect(label(3)).toMatchObject({
    position: 'Listening notes, 3 of 3',
    announcement: 'Chapter 2 of 2: Second chapter',
  })
  expect(label(4)).toMatchObject({ position: null, announcement: 'End of article' })
})
