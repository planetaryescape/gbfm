import type { RichContentBlock, RichContentInline } from '@gbfm/rich-content/schema'
import { Data } from 'effect'
import { expect, test } from 'vitest'

import { writeUpOf } from './writeUp'

const blocks = Data.taggedEnum<RichContentBlock>()

const inlines = Data.taggedEnum<RichContentInline>()

const text = (value: string): ReadonlyArray<RichContentInline> => [inlines.Text({ value })]

const heading = (value: string): RichContentBlock =>
  blocks.Heading({
    level: 2,
    children: text(value),
  })

const paragraph = (value: string): RichContentBlock =>
  blocks.Paragraph({
    children: text(value),
  })

const tracklist = blocks.Tracklist({ tracks: [{ title: 'Naschi' }] })

const writeUp = (...blocks: ReadonlyArray<RichContentBlock>) => writeUpOf({ version: 1, blocks })

test('a mix with only a tracklist has no write-up', () => {
  expect(writeUp(heading('Tracklist'), tracklist)).toEqual({ lead: [], rest: [] })
  expect(writeUpOf(undefined)).toEqual({ lead: [], rest: [] })
})

test('the opening keeps its heading and the rest waits behind it', () => {
  const context = heading('Context')
  const opening = paragraph('Recorded in one take.')
  const later = paragraph('More about the records.')

  expect(writeUp(context, opening, heading('tracklist'), tracklist, later)).toEqual({
    lead: [context, opening],
    rest: [later],
  })
})
