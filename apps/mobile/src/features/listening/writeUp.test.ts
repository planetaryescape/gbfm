import type { RichContentBlock, RichContentInline } from '@gbfm/rich-content/schema'
import { Data } from 'effect'
import { expect, test } from 'vitest'

import { writeUpContent, writeUpOf } from './writeUpContent'

const blocks = Data.taggedEnum<RichContentBlock>()

const inlines = Data.taggedEnum<RichContentInline>()

const strong = Data.taggedEnum<{
  readonly _tag: 'Strong'
  readonly children: ReadonlyArray<RichContentInline>
}>().Strong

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

test('private write-ups project nested mixed content to inert prose, while public blocks stay intact', () => {
  const image = inlines.Image({
    src: 'https://public.example.test/cover.jpg',
    alt: 'Cover description',
    title: null,
  })

  const nested = blocks.CardGroup({
    children: [
      blocks.Quote({
        children: [
          blocks.List({
            ordered: false,
            start: null,
            items: [
              {
                checked: null,
                children: [
                  blocks.Paragraph({
                    children: [
                      inlines.Text({ value: 'Listen: ' }),
                      strong({
                        children: [
                          inlines.Link({
                            href: 'https://third-party.example.test',
                            title: null,
                            children: [image],
                          }),
                        ],
                      }),
                    ],
                  }),
                ],
              },
            ],
          }),
        ],
      }),
    ],
  })

  const media = blocks.ExternalMediaEmbed({
    provider: 'youtube',
    title: 'Recorded conversation',
    canonicalUrl: 'https://youtube.com/watch?v=fixture',
    embedUrl: 'https://youtube.com/embed/fixture',
    aspectRatio: 1.5,
  })

  const music = blocks.MusicEmbed({
    music: {
      entityType: 'album',
      entityId: 'fixture',
      title: 'Record title',
      artists: ['Artist'],
      description: null,
      imageUrl: 'https://public.example.test/music.jpg',
      canonicalUrl: 'https://provider.example.test/album',
      links: [],
      tracks: [],
    },
    genres: [],
    blurb: 'Authored note',
    showTracks: false,
  })

  const table = blocks.Table({ align: [], rows: [[[image, inlines.Text({ value: ' Caption' })]]] })

  const document = {
    version: 1,
    blocks: [nested, media, music, table, paragraph('https://example.test stays plain text')],
  } satisfies Parameters<typeof writeUpOf>[0]

  expect(writeUpContent(document, null, 'private-preview')).toEqual({
    policy: 'private-preview',
    text: 'Listen: Cover description\n\nRecorded conversation\n\nRecord title · Artist\nAuthored note\n\nCover description Caption\n\nhttps://example.test stays plain text',
  })
  expect(writeUpContent(document, 'Fallback', 'public')).toEqual({
    policy: 'public',
    lead: [nested],
    rest: [media, music, table, document.blocks[4]],
    description: 'Fallback',
  })
  expect(writeUpContent(undefined, 'Private description', 'private-preview')).toEqual({
    policy: 'private-preview',
    text: 'Private description',
  })
})
