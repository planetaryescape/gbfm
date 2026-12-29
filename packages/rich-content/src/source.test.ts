/* oxlint-disable anti-slop-effect/no-manual-tagged-construction -- Structural expectations intentionally describe the public tagged result. */
import { Effect, Exit, Predicate, Schema } from 'effect'
import { describe, expect, test } from 'vitest'

import { RichContentDocument, SafeUrl } from './schema'
import { parseRichContent, safeUrl, validateForWrite } from './source'

describe('canonical rich content source', () => {
  test('selects a canvas without consuming the article or changing its layout', async () => {
    const source = '::canvas{name="boneless"}\n\n## The walk\n\nThe original notes.'
    const result = parseRichContent(source)

    expect(result.diagnostics).toEqual([])
    expect(result.document.canvas).toBe('boneless')
    expect(result.document).not.toHaveProperty('layout')
    expect(result.document.blocks.map((block) => block._tag)).toEqual(['Heading', 'Paragraph'])
    expect(Schema.decodeUnknownSync(RichContentDocument)(result.document)).toEqual(result.document)
    expect(Exit.isSuccess(await Effect.runPromiseExit(validateForWrite(source)))).toBe(true)
  })

  test('keeps the first valid canvas and preserves an independent text layout', () => {
    const result = parseRichContent(
      '::layout{name="spotlight"}\n\n::canvas{name="first"}\n\n::canvas{name="second"}\n\nNotes.',
    )

    expect(result.document.canvas).toBe('first')
    expect(result.document.layout).toBe('spotlight')
    expect(result.document.blocks).toHaveLength(1)
  })

  test.each([
    '::canvas',
    '::canvas{name="../private"}',
    '::canvas{name="/boneless"}',
    '::canvas{name="UPPER"}',
    '::canvas{name="two--hyphens"}',
    '::canvas{name="boneless" url="https://example.com"}',
    `::canvas{name="${'a'.repeat(65)}"}`,
  ])('rejects invalid canvas selection %s without removing the prose', async (directive) => {
    const source = `${directive}\n\nOriginal prose.`
    const result = parseRichContent(source)

    expect(result.document).not.toHaveProperty('canvas')
    expect(result.document.blocks).toHaveLength(1)
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'invalid-directive-attribute' }),
    )
    expect(Exit.isFailure(await Effect.runPromiseExit(validateForWrite(source)))).toBe(true)
  })

  test('does not activate nested canvas directives or add a canvas to plain prose', () => {
    expect(parseRichContent('Original prose.').document).not.toHaveProperty('canvas')
    expect(parseRichContent('> ::canvas{name="boneless"}').document).not.toHaveProperty('canvas')
    expect(parseRichContent('```\n::canvas{name="boneless"}\n```').document).not.toHaveProperty(
      'canvas',
    )
  })

  test.each(['re:fikks', 're:prises', 'Re:fikks', 'pre:release', '音:楽'])(
    'preserves the colon-separated word %s in normal and public prose',
    async (word) => {
      const source = `a ${word} of this would bang`

      for (const publicSourceProse of [false, true]) {
        const result = parseRichContent(source, { publicSourceProse })
        const paragraph = result.document.blocks[0]
        expect(result.diagnostics).toEqual([])
        expect(paragraph?._tag).toBe('Paragraph')

        if (paragraph?._tag !== 'Paragraph') throw new Error('Expected paragraph')
        expect(
          paragraph.children
            .flatMap((inline) => (Predicate.isTagged(inline, 'Text') ? [inline.value] : []))
            .join(''),
        ).toBe(source)
      }

      expect(Exit.isSuccess(await Effect.runPromiseExit(validateForWrite(source)))).toBe(true)
    },
  )

  test('keeps labelled and attributed inline directives out of anonymous source prose', () => {
    for (const source of ['re:widget[private]', 're:widget{token="secret"}']) {
      const result = parseRichContent(source, { publicSourceProse: true })
      const projected = JSON.stringify(result.document)
      expect(projected).toContain('[Unsupported markup omitted]')
      expect(projected).not.toContain('private')
      expect(projected).not.toContain('secret')
    }
  })

  test('parses native micro references, normalizes IDs and preserves surrounding prose', () => {
    const id = 'B19847C2-FE58-4FD8-878A-B2FAF138DFD7'
    const parsed = parseRichContent(`before\n\n::micro{id="${id}"}\n\nafter`)
    expect(parsed.diagnostics).toEqual([])
    expect(parsed.document.blocks[1]).toEqual({
      _tag: 'EmbedReference',
      reference: { _tag: 'MicroPost', postId: id.toLowerCase() },
    })
    expect(parsed.document.blocks).toHaveLength(3)
  })

  test('rejects invalid, remote, inline and container micro references and excess embeds', async () => {
    for (const source of [
      '::micro{id="not-an-id"}',
      '::micro{url="https://example.com/tweet"}',
      '::micro{id="b19847c2-fe58-4fd8-878a-b2faf138dfd7" owner="someone"}',
      ':micro{id="b19847c2-fe58-4fd8-878a-b2faf138dfd7"}',
      ':::micro{id="b19847c2-fe58-4fd8-878a-b2faf138dfd7"}\ntext\n:::',
      Array.from({ length: 17 }, () => '::micro{id="b19847c2-fe58-4fd8-878a-b2faf138dfd7"}').join(
        '\n\n',
      ),
    ])
      expect(Exit.isFailure(await Effect.runPromiseExit(validateForWrite(source)))).toBe(true)
  })

  test('micro cards round-trip as attributed quotes with a readable legacy body', () => {
    const value = {
      version: 1,
      blocks: [
        {
          _tag: 'Quote',
          micro: {
            postId: 'b19847c2-fe58-4fd8-878a-b2faf138dfd7',
            slug: 'canon',
            title: null,
            createdAt: '2026-11-24T08:25:34.463Z',
            authors: [{ name: 'Guide Fari', username: 'guidefari' }],
          },
          children: [
            {
              _tag: 'Paragraph',
              children: [
                {
                  _tag: 'Link',
                  href: '/tweet/canon',
                  title: null,
                  children: [{ _tag: 'Text', value: 'View original note on GBFM' }],
                },
              ],
            },
          ],
        },
      ],
    }

    expect(Schema.decodeUnknownSync(RichContentDocument)(value)).toEqual(value)
  })

  test('accepts more than fifty native music cards including nested card groups', async () => {
    const source = `:::cards\n${Array.from(
      { length: 120 },
      (_, index) => `::track{id="track-${index}"}`,
    ).join('\n')}\n:::`

    const result = parseRichContent(source)

    expect(result.diagnostics).toEqual([])
    expect(result.document.blocks[0]).toMatchObject({
      _tag: 'CardGroup',
      children: Array.from({ length: 120 }, () => ({ _tag: 'EmbedReference' })),
    })
    expect(Exit.isSuccess(await Effect.runPromiseExit(validateForWrite(source)))).toBe(true)
  })

  test('keeps the separate external-player budget and document safety guards', async () => {
    const players = Array.from(
      { length: 51 },
      (_, index) => `::media{url="https://www.youtube.com/watch?v=video${index}"}`,
    ).join('\n\n')

    expect(parseRichContent(players).diagnostics).toContainEqual(
      expect.objectContaining({ message: 'External media embed limit exceeded' }),
    )
    expect(Exit.isFailure(await Effect.runPromiseExit(validateForWrite(players)))).toBe(true)

    const mixed = [
      ...Array.from({ length: 60 }, (_, index) => `::track{id="track-${index}"}`),
      ...Array.from(
        { length: 50 },
        (_, index) => `::media{url="https://www.youtube.com/watch?v=video${index}"}`,
      ),
    ].join('\n\n')

    expect(parseRichContent(mixed).diagnostics).toEqual([])
    expect(parseRichContent('x'.repeat(102_401)).diagnostics).toContainEqual(
      expect.objectContaining({ message: 'Source size limit exceeded' }),
    )
    expect(
      parseRichContent(Array.from({ length: 2_001 }, () => 'paragraph').join('\n\n')).diagnostics,
    ).toContainEqual(expect.objectContaining({ message: 'Block limit exceeded' }))
  })

  test('preserves asymmetric GFM structure', () => {
    const result = parseRichContent(
      '## *Hello*\n\n3. first\n   - nested\n\n![cover](/cover.jpg)\n\n| A | B |\n| :- | -: |\n| x | y |',
    )

    expect(result.diagnostics).toEqual([])
    expect(result.document.blocks.map((block) => block._tag)).toEqual([
      'Heading',
      'List',
      'Paragraph',
      'Table',
    ])
    expect(result.document.blocks[1]).toMatchObject({
      _tag: 'List',
      ordered: true,
      start: 3,
      items: [{ children: [{ _tag: 'Paragraph' }, { _tag: 'List', ordered: false }] }],
    })
    expect(result.document.blocks[2]).toMatchObject({
      _tag: 'Paragraph',
      children: [{ _tag: 'Image', src: '/cover.jpg', alt: 'cover' }],
    })
    expect(result.document.blocks[3]).toMatchObject({ _tag: 'Table', align: ['left', 'right'] })
  })

  test('keeps unsafe authored input inert while preserving ordinary prose', () => {
    const result = parseRichContent(
      '<script>alert(1)</script>\n\n[bad](javascript:alert(1)) and ![vector](data:image/svg+xml,x)\n\nA {brace} and 2 < 3.',
    )

    expect(result.document.blocks[0]).toMatchObject({ _tag: 'Unsupported', reason: 'raw-html' })
    expect(JSON.stringify(result.document)).not.toContain('javascript:')
    expect(JSON.stringify(result.document)).not.toContain('data:image')
    expect(result.document.blocks.at(-1)).toMatchObject({
      _tag: 'Paragraph',
      children: [{ value: 'A {brace} and 2 < 3.' }],
    })
  })

  test('promotes only standalone provider URLs and normalizes directive options', () => {
    const url = 'https://open.spotify.com/track/abc'

    const result = parseRichContent(
      `${url}\n\nListen to [this](${url}).\n\n::track{url="${url}" genres=" dnb, experimental, dnb " tracks="false"}`,
    )

    expect(result.document.blocks[0]).toMatchObject({
      _tag: 'EmbedReference',
      reference: { _tag: 'MusicUrl', entityType: 'track' },
    })
    expect(result.document.blocks[1]).toMatchObject({
      _tag: 'Paragraph',
      children: [{ value: 'Listen to ' }, { _tag: 'Link' }, { value: '.' }],
    })
    expect(result.document.blocks[2]).toMatchObject({
      reference: { genres: ['dnb', 'experimental'], showTracks: false },
    })
  })

  test('uses purpose-specific URL rules and strict write validation', async () => {
    expect(safeUrl('mailto:hello@example.com', 'link')).toBe('mailto:hello@example.com')
    expect(safeUrl('mailto:hello@example.com', 'image')).toBeNull()
    expect(safeUrl('https://user@example.com/x', 'link')).toBeNull()
    expect(safeUrl('https://example.com:444/x', 'link')).toBeNull()
    expect(Schema.decodeUnknownResult(SafeUrl)('javascript:alert(1)')._tag).toBe('Failure')
    expect(Schema.decodeUnknownResult(SafeUrl)('/safe/path')._tag).toBe('Success')
    expect(Exit.isFailure(await Effect.runPromiseExit(validateForWrite('::unknown{x="y"}')))).toBe(
      true,
    )
    expect(
      Exit.isSuccess(await Effect.runPromiseExit(validateForWrite('ordinary { prose < text'))),
    ).toBe(true)
  })

  test('renders a historical empty link as inert label text', () => {
    const result = parseRichContent('[Liquid dnb]()')

    expect(result.diagnostics).toEqual([])
    expect(result.document.blocks).toEqual([
      { _tag: 'Paragraph', children: [{ _tag: 'Text', value: 'Liquid dnb' }] },
    ])
  })

  test('preserves rejected directive source as inert text', () => {
    const source = '::unknown{x="y"}'

    expect(parseRichContent(source).document.blocks).toEqual([
      { _tag: 'Unsupported', source, reason: 'unknown-directive' },
    ])
  })

  test('keeps commentary on catalog music cards', () => {
    const [card] = parseRichContent(
      '::track{id="dcfae01d" blurb="Matope has such a nice tempo to it."}',
    ).document.blocks

    expect(card).toEqual({
      _tag: 'EmbedReference',
      reference: {
        _tag: 'MusicCatalog',
        entityType: 'track',
        entityId: 'dcfae01d',
        blurb: 'Matope has such a nice tempo to it.',
        showTracks: true,
      },
    })
  })

  test('reads a top-level layout directive as document presentation, not a block', () => {
    const result = parseRichContent('::layout{name="spotlight"}\n\n## Zimbabwe')

    expect(result.diagnostics).toEqual([])
    expect(result.document.layout).toBe('spotlight')
    expect(result.document.blocks.map((block) => block._tag)).toEqual(['Heading'])
  })

  test('omits layout when absent and rejects unknown layouts without rendering them', () => {
    expect(parseRichContent('Plain prose.').document).not.toHaveProperty('layout')

    const result = parseRichContent('::layout{name="carousel"}\n\nProse.')

    expect(result.document).not.toHaveProperty('layout')
    expect(result.document.blocks.map((block) => block._tag)).toEqual(['Paragraph'])
    expect(result.diagnostics.map((item) => item.code)).toEqual(['invalid-directive-attribute'])
  })

  test('keeps documents without a layout decodable by the published schema', () => {
    const decode = Schema.decodeUnknownSync(RichContentDocument)

    expect(decode({ version: 1, blocks: [] })).toEqual({ version: 1, blocks: [] })
    expect(decode({ version: 1, blocks: [], layout: 'spotlight' }).layout).toBe('spotlight')
  })
})
