import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { Schema } from 'effect'
import { describe, expect, it } from 'vitest'

import { liftTracklist } from './mix-document'
import { annotateMix, MixNoteItem, MixNoteSection } from './mix-notes-document'

const parse = (source: string) =>
  Schema.decodeUnknownSync(RichContentDocument)(parseRichContent(source).document)

const summary = (source: string) => {
  const document = parse(source)
  const lifted = liftTracklist(document)
  const sections = annotateMix(document.blocks, (lifted ?? document).blocks)

  return sections?.map((section) =>
    MixNoteSection.match(section, {
      Prose: ({ items }) => ({ prose: items.length }),
      Notes: ({ notes }) => ({
        notes: notes.map((note) => ({
          label: note.label,
          seconds: note.seconds,
          references: note.items.flatMap((item) =>
            MixNoteItem.match(item, { Block: () => [], Reference: ({ url }) => [url] }),
          ),
        })),
      }),
    }),
  )
}

const indented = `Opening words.

06:00 - A **quieter** track.
    ::track{url="https://open.spotify.com/track/abc"}

10:00 - Another one.

Still about that one.

# Tracklist

:::tracklist
- 00:00 Intro
:::

Closing words.`

describe('annotateMix', () => {
  it('groups timed paragraphs in authored order and ends at the removed tracklist', () => {
    expect(summary(indented)).toEqual([
      { prose: 1 },
      {
        notes: [
          { label: '06:00', seconds: 360, references: ['https://open.spotify.com/track/abc'] },
          { label: '10:00', seconds: 600, references: [] },
        ],
      },
      { prose: 1 },
    ])
  })

  it('keeps the written words and drops only the time prefix and directive syntax', () => {
    const rendered = JSON.stringify(annotateMix(parse(indented).blocks))

    for (const words of ['Opening words.', 'quieter', ' track.', 'Still about that one.'])
      expect(rendered).toContain(words)
    expect(rendered).not.toContain('::track')
    expect(rendered).not.toContain('06:00 -')
  })

  it('keeps prose that follows a recovered directive in the same paragraph', () => {
    const sections = annotateMix(
      parse('Before.\n    ::album{url="https://open.spotify.com/album/abc"}\nAfter.').blocks,
    )

    expect(JSON.stringify(sections)).toContain('Before.')
    expect(JSON.stringify(sections)).toContain('After.')
    expect(JSON.stringify(sections)).toContain('Reference')
  })

  it('recovers adjacent directive lines and keeps the words and links that follow', () => {
    const sections = annotateMix(
      parse(
        [
          'Before.',
          '    ::track{url="https://open.spotify.com/track/one"}',
          '    ::track{url="https://open.spotify.com/track/two"}',
          'After, with [a link](https://example.com/read).',
        ].join('\n'),
      ).blocks,
    )

    const rendered = sections?.flatMap((section) =>
      MixNoteSection.match(section, {
        Notes: () => [],
        Prose: ({ items }) =>
          items.map((item) =>
            MixNoteItem.match(item, {
              Reference: ({ url }) => url,
              Block: ({ block }) => JSON.stringify(block),
            }),
          ),
      }),
    )

    expect(rendered).toEqual([
      expect.stringContaining('Before.'),
      'https://open.spotify.com/track/one',
      'https://open.spotify.com/track/two',
      expect.stringMatching(/After, with .*example\.com\/read/),
    ])
    expect(JSON.stringify(rendered)).not.toContain('::track')
  })

  it('leaves ordinary write-ups and unrecognised directive text alone', () => {
    expect(summary('Plain words.\n\n10:00 - a single time is not a tracklist.')).toBeUndefined()
    expect(summary('Words\n    ::track{url="https://example.com/track/abc"}')).toBeUndefined()
    expect(summary('Words\n    ::track{url="https://open.spotify.com/album/abc"}')).toBeUndefined()
    expect(summary('Try `::track{url="..."}` in a post.')).toBeUndefined()
  })
})
