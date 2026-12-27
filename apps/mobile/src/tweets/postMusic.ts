import type { RichContentBlock } from '@gbfm/rich-content/schema'
import { Data, Match, Predicate } from 'effect'

import type { Tweet, TweetMusic } from '@/api/tweets'

export type MusicEmbed = Extract<RichContentBlock, { readonly _tag: 'MusicEmbed' }>

type Inline = Extract<RichContentBlock, { readonly _tag: 'Paragraph' }>['children'][number]

const Blocks = Data.taggedEnum<RichContentBlock>()

const Inlines = Data.taggedEnum<Inline>()

export const embedMusic = ({ music }: MusicEmbed): TweetMusic => ({
  entity: {
    id: music.entityId ?? music.canonicalUrl,
    type: music.entityType,
    title: music.title,
    artistNames: music.artists,
    coverImageUrl: music.imageUrl,
  },
  links: music.links.length > 0 ? music.links : [{ platform: 'website', url: music.canonicalUrl }],
})

export const musicIn = (blocks: ReadonlyArray<RichContentBlock>): ReadonlyArray<MusicEmbed> =>
  blocks.flatMap((block) =>
    Match.value(block).pipe(
      Match.tag('MusicEmbed', (embed): ReadonlyArray<MusicEmbed> => [embed]),
      Match.tag('Quote', 'CardGroup', ({ children }) => musicIn(children)),
      Match.tag('List', ({ items }) => items.flatMap((item) => musicIn(item.children))),
      Match.orElse((): ReadonlyArray<MusicEmbed> => []),
    ),
  )

const notesOf = ({ blurb, showTracks, music }: MusicEmbed): ReadonlyArray<RichContentBlock> => [
  ...(blurb ? [Blocks.Paragraph({ children: [Inlines.Text({ value: blurb })] })] : []),
  ...(showTracks && music.tracks.length > 0
    ? [Blocks.Tracklist({ tracks: music.tracks.map(({ title }) => ({ title })) })]
    : []),
]

export const soleMusic = (blocks: ReadonlyArray<RichContentBlock>) => {
  const [embed, ...others] = musicIn(blocks)

  if (!embed || others.length > 0) return null

  const index = blocks.indexOf(embed)

  if (index === -1 || Predicate.isTagged(blocks[index - 1], 'Heading')) return null

  return {
    embed,
    blocks: [...blocks.slice(0, index), ...notesOf(embed), ...blocks.slice(index + 1)],
  }
}

export const tweetLead = ({
  music,
  richContent,
}: Pick<Tweet, 'music' | 'richContent'>): {
  readonly music: TweetMusic | null
  readonly blocks: ReadonlyArray<RichContentBlock>
} => {
  const blocks = richContent?.blocks ?? []

  if (music && !musicIn(blocks).some((block) => block.music.entityId === music.entity.id))
    return {
      music,
      blocks,
    }

  const sole = soleMusic(blocks)

  return sole ? { music: embedMusic(sole.embed), blocks: sole.blocks } : { music: null, blocks }
}
