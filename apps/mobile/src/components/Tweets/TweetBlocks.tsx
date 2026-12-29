import { Match } from 'effect'
import type { ReactNode } from 'react'
import { Text, View } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { embedMusic } from '@/tweets/postMusic'
import { keyedContent, type TweetBlock } from '@/tweets/tweetContent'

import { postText, type PostScale } from './postText'
import { ReaderScrollView } from './SwipeExclusion'
import { TweetInlineContent } from './TweetInline'
import { TweetExternalCard } from './TweetMedia'
import { TweetMusicCard } from './TweetMusicCard'

function Block({
  block,
  scale,
}: {
  readonly block: TweetBlock
  readonly scale: PostScale
}): ReactNode {
  const colors = useThemeColors()

  const textStyle = { ...postText[scale], color: colors.ink }

  return Match.valueTags(block, {
    Paragraph: ({ children }) => <TweetInlineContent inlines={children} scale={scale} />,
    Heading: ({ children }) => <TweetInlineContent inlines={children} scale='lead' />,
    Quote: ({ children }) => (
      <View style={{ borderLeftWidth: 2, borderColor: colors.line, paddingLeft: 12 }}>
        <TweetBlocks blocks={children} scale={scale} />
      </View>
    ),
    CardGroup: ({ children }) => <TweetBlocks blocks={children} scale={scale} />,
    List: ({ items, ordered, start }) => (
      <View style={{ gap: 8 }}>
        {keyedContent(items).map(({ item, key }, index) => (
          <View key={key} style={{ flexDirection: 'row', gap: 8 }}>
            <Text style={textStyle}>{ordered ? `${(start ?? 1) + index}.` : '•'}</Text>
            <View style={{ flex: 1 }}>
              <TweetBlocks blocks={item.children} scale={scale} />
            </View>
          </View>
        ))}
      </View>
    ),
    Code: ({ value }) => (
      <Text selectable style={{ ...textStyle, backgroundColor: colors.fill, padding: 12 }}>
        {value}
      </Text>
    ),
    ThematicBreak: () => <View style={{ height: 1, backgroundColor: colors.line }} />,
    Table: ({ rows }) => (
      <ReaderScrollView horizontal>
        <View style={{ gap: 8 }}>
          {keyedContent(rows).map(({ item: row, key }) => (
            <View key={key} style={{ flexDirection: 'row', gap: 16 }}>
              {keyedContent(row).map(({ item: cell, key: cellKey }) => (
                <View key={cellKey} style={{ width: 160 }}>
                  <TweetInlineContent inlines={cell} scale={scale} />
                </View>
              ))}
            </View>
          ))}
        </View>
      </ReaderScrollView>
    ),
    MusicEmbed: (embed) => (
      <View style={{ gap: 10 }}>
        <TweetMusicCard music={embedMusic(embed)} />
        {embed.blurb ? <Text style={textStyle}>{embed.blurb}</Text> : null}
        {embed.showTracks
          ? keyedContent(embed.music.tracks).map(({ item, key }) => (
              <Text key={key} style={textStyle}>
                {item.title}
              </Text>
            ))
          : null}
      </View>
    ),
    ExternalMediaEmbed: ({ provider, title, canonicalUrl }) => (
      <TweetExternalCard title={title} provider={provider} href={canonicalUrl} />
    ),
    Tracklist: ({ tracks }) => (
      <View style={{ gap: 6 }}>
        {keyedContent(tracks).map(({ item, key }) => (
          <Text key={key} style={textStyle}>
            {item.title}
          </Text>
        ))}
      </View>
    ),
    UnavailableEmbed: ({ label, href }) =>
      href ? (
        <TweetExternalCard title={label} provider='original content' href={href} />
      ) : (
        <Text style={textStyle}>{label}</Text>
      ),
    Unsupported: () => <Text style={textStyle}>This content isn't available in the app.</Text>,
  })
}

export function TweetBlocks({
  blocks,
  scale,
}: {
  readonly blocks: ReadonlyArray<TweetBlock>
  readonly scale: PostScale
}): ReactNode {
  return (
    <View style={{ gap: 12 }}>
      {keyedContent(blocks).map(({ item, key }) => (
        <Block key={key} block={item} scale={scale} />
      ))}
    </View>
  )
}
