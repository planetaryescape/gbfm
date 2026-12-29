import type { RichContentBlock } from '@gbfm/rich-content/schema'
import { youtubeVideoId } from '@gbfm/rich-content/spotlight'
import { Predicate } from 'effect'
import { Text, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { useInlineSwipeExclusion } from '@/components/Tweets/SwipeExclusion'
import { TweetBlocks } from '@/components/Tweets/TweetBlocks'
import { InlineText, TweetInlineContent } from '@/components/Tweets/TweetInline'
import { mentionSegments, musicMentions } from '@/editorial/musicMentions'
import { useThemeColors } from '@/theme/colors'
import type { MusicEmbed } from '@/tweets/postMusic'
import { keyedContent } from '@/tweets/tweetContent'

import { SpotlightBlockFlow } from './SpotlightBlockFlow'
import { SpotlightMusicCard } from './SpotlightMusicCard'
import { SpotlightVideo } from './SpotlightVideo'

type Paragraph = Extract<RichContentBlock, { readonly _tag: 'Paragraph' }>

export type PageMusic = {
  readonly music: ReadonlyArray<MusicEmbed>
  readonly selected: MusicEmbed | null
  readonly onSelect: (music: MusicEmbed) => void
}

function MentionParagraph({
  block,
  context,
}: {
  readonly block: Paragraph
  readonly context: PageMusic
}) {
  const colors = useThemeColors()
  const excludeSwipe = useInlineSwipeExclusion()
  const titles = context.music.map((item) => item.music.title)

  return (
    <TweetInlineContent
      inlines={block.children}
      scale='body'
      renderText={(inlines) =>
        keyedContent(inlines).map(({ item, key }) => {
          if (!Predicate.isTagged(item, 'Text')) return <InlineText key={key} inlines={[item]} />

          const matches = musicMentions(item.value, titles)

          if (matches.length === 0) return <Text key={key}>{item.value}</Text>

          return (
            <Text key={key}>
              {mentionSegments(item.value, matches).map((segment) =>
                segment.reference === null ? (
                  <Text key={segment.start}>{segment.text}</Text>
                ) : (
                  <Text
                    key={segment.start}
                    accessibilityRole='button'
                    accessibilityHint='Chooses this record for the play control below'
                    onPressIn={excludeSwipe}
                    onPress={() => {
                      const record = context.music[segment.reference ?? -1]

                      if (record) context.onSelect(record)
                    }}
                    style={{
                      textDecorationLine: 'underline',
                      textDecorationColor: colors.dim,
                      textDecorationStyle: 'dotted',
                    }}>
                    {segment.text}
                  </Text>
                ),
              )}
            </Text>
          )
        })
      }
    />
  )
}

function SpotlightBlock({
  block,
  context,
}: {
  readonly block: RichContentBlock
  readonly context: PageMusic
}) {
  if (Predicate.isTagged(block, 'MusicEmbed'))
    return (
      <SpotlightMusicCard
        block={block}
        compact={false}
        selected={context.selected === block}
        onSelect={() => context.onSelect(block)}
      />
    )

  if (Predicate.isTagged(block, 'CardGroup'))
    return <SpotlightBlocks blocks={block.children} context={context} />

  if (Predicate.isTagged(block, 'Quote'))
    return <EditorialQuote blocks={block.children} context={context} />

  if (Predicate.isTagged(block, 'List'))
    return (
      <View style={{ gap: 10 }}>
        {keyedContent(block.items).map(({ item, key }, index) => (
          <View key={key} style={{ flexDirection: 'row', gap: 8 }}>
            <AppText>{block.ordered ? `${(block.start ?? 1) + index}.` : '•'}</AppText>
            <View style={{ flex: 1 }}>
              <SpotlightBlocks blocks={item.children} context={context} />
            </View>
          </View>
        ))}
      </View>
    )

  if (Predicate.isTagged(block, 'Paragraph') && context.music.length > 0)
    return <MentionParagraph block={block} context={context} />

  if (Predicate.isTagged(block, 'ExternalMediaEmbed') && block.provider === 'youtube') {
    const id = youtubeVideoId(block.canonicalUrl)

    if (id) return <SpotlightVideo id={id} title={block.title} canonicalUrl={block.canonicalUrl} />
  }

  return <TweetBlocks blocks={[block]} scale='body' />
}

function EditorialQuote({
  blocks,
  context,
}: {
  readonly blocks: ReadonlyArray<RichContentBlock>
  readonly context: PageMusic
}) {
  const colors = useThemeColors()

  return (
    <View style={{ borderLeftWidth: 2, borderColor: colors.line, paddingLeft: 12 }}>
      <SpotlightBlocks blocks={blocks} context={context} />
    </View>
  )
}

export function SpotlightBlocks({
  blocks,
  context,
}: {
  readonly blocks: ReadonlyArray<RichContentBlock>
  readonly context: PageMusic
}) {
  return (
    <View style={{ gap: 20 }}>
      <SpotlightBlockFlow
        blocks={blocks}
        renderMusic={(block, compact) => (
          <SpotlightMusicCard
            block={block}
            compact={compact}
            selected={context.selected === block}
            onSelect={() => context.onSelect(block)}
          />
        )}
        renderBlock={(block) => <SpotlightBlock block={block} context={context} />}
        renderRow={(children, count) => (
          <View style={{ flexDirection: 'row', gap: 12 }}>
            {children}
            {count === 1 ? <View style={{ flex: 1 }} /> : null}
          </View>
        )}
      />
    </View>
  )
}
