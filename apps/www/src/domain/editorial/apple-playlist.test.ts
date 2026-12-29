import {
  type RichContentBlock,
  type RichContentInline,
  RichContentDocument,
} from '@gbfm/rich-content/schema'
import { Data, Schema } from 'effect'
import { expect, it } from 'vitest'

import { applePlaylistLinks } from './apple-playlist'

const Block = Data.taggedEnum<RichContentBlock>()

const Inline = Data.taggedEnum<RichContentInline>()

const music = (url: string) =>
  Block.MusicEmbed({
    music: {
      entityType: 'track',
      entityId: null,
      title: 'A track',
      artists: ['An artist'],
      description: null,
      imageUrl: null,
      canonicalUrl: url,
      links: [{ platform: 'apple_music', url }],
      tracks: [],
    },
    genres: [],
    blurb: null,
    showTracks: false,
  })

it('keeps song order through groups, quotes and lists, skipping albums and deduplicating song selections', () => {
  const first = 'https://music.apple.com/za/album/x/123?i=456'
  const second = 'https://music.apple.com/gb/song/y/789'

  const document = Schema.decodeUnknownSync(RichContentDocument)({
    version: 1,
    blocks: [
      Block.Paragraph({ children: [Inline.Text({ value: 'An ordinary paragraph.' })] }),
      Block.CardGroup({ children: [music(first)] }),
      Block.Quote({
        children: [
          Block.List({
            ordered: false,
            start: null,
            items: [{ checked: null, children: [music(second), music(first)] }],
          }),
        ],
      }),
      music('https://music.apple.com/za/album/x/123'),
    ],
  })

  expect(applePlaylistLinks(document)).toEqual([first, second])
})
