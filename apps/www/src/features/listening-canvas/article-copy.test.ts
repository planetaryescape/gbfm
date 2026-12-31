import type { RichContentBlock, RichContentInline } from '@gbfm/rich-content/schema'
import { Data } from 'effect'
import { describe, expect, it } from 'vitest'

import { articleCopy } from './article-copy'

const Block = Data.taggedEnum<RichContentBlock>()

const Inline = Data.taggedEnum<RichContentInline>()

const text = (value: string) => Inline.Text({ value })

const paragraph = (value: string) => Block.Paragraph({ children: [text(value)] })

const heading = (level: 2 | 3, value: string) => Block.Heading({ level, children: [text(value)] })

const track = (entityId: string) =>
  Block.MusicEmbed({
    music: {
      entityType: 'track',
      entityId,
      title: entityId,
      artists: [],
      description: null,
      imageUrl: null,
      canonicalUrl: 'https://goosebumps.fm',
      links: [],
      tracks: [],
    },
    genres: [],
    blurb: null,
    showTracks: false,
  })

const copyOf = (...blocks: ReadonlyArray<RichContentBlock>) => articleCopy({ version: 1, blocks })

describe('article copy', () => {
  it('reads the opening paragraphs as the introduction', () => {
    const copy = copyOf(paragraph('One'), paragraph('Two'), heading(2, 'Later'), paragraph('Three'))

    expect(copy.intro).toEqual([['One'], ['Two']])
  })

  it('gives each track the prose from its own section, quotes included', () => {
    const { notes, annotated, related } = copyOf(
      heading(2, 'Chapter'),
      heading(3, 'First'),
      track('a'),
      paragraph('About a'),
      Block.Quote({ children: [paragraph('Quoted')] }),
      heading(3, 'Pair'),
      paragraph('Before'),
      Block.CardGroup({ children: [track('b'), track('c')] }),
      paragraph('After'),
    )

    expect(notes.get('a')).toEqual([['About a'], ['Quoted']])
    expect(notes.get('b')).toEqual([['Pair'], ['Before'], ['After']])
    expect(notes.get('c')).toEqual(notes.get('b'))
    expect([...annotated]).toEqual(['a', 'b', 'c'])
    expect([...related]).toEqual([
      ['b', ['c']],
      ['c', ['b']],
    ])
  })

  it('falls back to the chapter opening when a track has no note of its own', () => {
    const { notes, annotated } = copyOf(
      heading(2, 'Chapter'),
      paragraph('About everyone here'),
      heading(3, 'Bare'),
      track('a'),
      heading(2, 'Silent chapter'),
      heading(3, 'Bare too'),
      track('b'),
    )

    expect(notes.get('a')).toEqual([['About everyone here']])
    expect(annotated.size).toBe(0)
    expect(notes.has('b')).toBe(false)
  })

  it('keeps links and leaves the prototype walk out', () => {
    const { notes } = copyOf(
      heading(2, 'Chapter'),
      track('a'),
      Block.Paragraph({
        children: [
          text('See '),
          Inline.Link({ href: 'https://example.com', title: null, children: [text('this')] }),
        ],
      }),
      heading(2, 'The walk'),
      paragraph('Generated'),
      track('b'),
    )

    expect(notes.get('a')).toEqual([['See ', { text: 'this', href: 'https://example.com' }]])
    expect(notes.has('b')).toBe(false)
  })

  it('is empty without an article', () => {
    expect(articleCopy(undefined)).toEqual({
      intro: [],
      notes: new Map(),
      annotated: new Set(),
      related: new Map(),
    })
  })
})
