import type { RichContentBlock, RichContentDocument } from '@gbfm/rich-content/schema'
import { Array, Match } from 'effect'

import { appleMusicEntityFromUrl } from '../../apple-music/entity'

interface LinkedSong {
  readonly id: string
  readonly url: string
}

const songsInBlock = (block: RichContentBlock): ReadonlyArray<LinkedSong> =>
  Match.value(block).pipe(
    Match.tag('MusicEmbed', ({ music }) =>
      music.links.flatMap(({ platform, url }) => {
        if (platform !== 'apple_music') return []
        const entity = appleMusicEntityFromUrl(url)

        return entity?.kind === 'song' ? [{ id: entity.id, url }] : []
      }),
    ),
    Match.tag('CardGroup', 'Quote', ({ children }) => children.flatMap(songsInBlock)),
    Match.tag('List', ({ items }) =>
      items.flatMap(({ children }) => children.flatMap(songsInBlock)),
    ),
    Match.tag(
      'Paragraph',
      'Heading',
      'Code',
      'ThematicBreak',
      'Table',
      'ExternalMediaEmbed',
      'Tracklist',
      'UnavailableEmbed',
      'Unsupported',
      () => [],
    ),
    Match.exhaustive,
  )

export const applePlaylistLinks = (document: RichContentDocument): ReadonlyArray<string> =>
  Array.dedupeWith(
    document.blocks.flatMap(songsInBlock),
    (left, right) => left.id === right.id,
  ).map(({ url }) => url)
