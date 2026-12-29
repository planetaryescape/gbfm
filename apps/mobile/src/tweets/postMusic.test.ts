import type { RichContentBlock } from '@gbfm/rich-content/schema'
import { Data } from 'effect'
import { expect, test } from 'vitest'

import { embedMusic, musicIn, tweetLead } from './postMusic'

const Blocks = Data.taggedEnum<RichContentBlock>()

const Inlines =
  Data.taggedEnum<Extract<RichContentBlock, { readonly _tag: 'Paragraph' }>['children'][number]>()

const record = Blocks.MusicEmbed({
  music: {
    entityType: 'album',
    entityId: 'record',
    title: 'Fixture record',
    artists: ['Fixture artist'],
    description: null,
    imageUrl: 'https://example.com/art.jpg',
    canonicalUrl: 'https://example.com/record',
    links: [],
    tracks: [{ title: 'Opening track', artists: [], url: null }],
  },
  genres: [],
  blurb: 'Keep these listening notes.',
  showTracks: true,
})

const paragraph = Blocks.Paragraph({ children: [Inlines.Text({ value: 'A listening note.' })] })

test('a sole record leads a tweet without losing its blurb, tracklist or surrounding text', () => {
  const result = tweetLead({
    music: null,
    richContent: { version: 1, blocks: [paragraph, record, paragraph] },
  })

  expect(result.music).toMatchObject({
    entity: { id: 'record', title: 'Fixture record' },
    links: [{ platform: 'website', url: 'https://example.com/record' }],
  })
  expect(result.blocks).toEqual([
    paragraph,
    Blocks.Paragraph({ children: [Inlines.Text({ value: 'Keep these listening notes.' })] }),
    Blocks.Tracklist({ tracks: [{ title: 'Opening track' }] }),
    paragraph,
  ])
})

test('a linked attachment already inside a group is not shown twice or moved out of context', () => {
  const blocks = [Blocks.CardGroup({ children: [record] })]

  expect(tweetLead({ music: embedMusic(record), richContent: { version: 1, blocks } })).toEqual({
    music: null,
    blocks,
  })
})

test('multiple records and records under a heading keep their authored order', () => {
  const heading = Blocks.Heading({
    level: 2,
    children: [Inlines.Text({ value: 'A record' })],
  })

  for (const blocks of [
    [record, paragraph, record],
    [heading, record],
  ]) {
    expect(tweetLead({ music: null, richContent: { version: 1, blocks } })).toEqual({
      music: null,
      blocks,
    })
  }
})

test('the page play control can choose records inside quotes, lists and card groups in order', () => {
  const second = { ...record, music: { ...record.music, title: 'Second record' } }

  const blocks: ReadonlyArray<RichContentBlock> = [
    Blocks.Quote({ children: [Blocks.CardGroup({ children: [record] })] }),
    Blocks.List({ ordered: true, start: 3, items: [{ checked: null, children: [second] }] }),
  ]

  expect(musicIn(blocks).map(({ music }) => music.title)).toEqual([
    'Fixture record',
    'Second record',
  ])
})
