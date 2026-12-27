import { View } from 'react-native'

import type { Tweet, TweetMusic } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import type { TweetBlock } from '@/tweets/tweetContent'
import { keyedParagraphs } from '@/tweets/tweetText'

import { postText, type PostScale } from './postText'
import { TweetBlocks } from './TweetBlocks'
import { TweetMusicCard } from './TweetMusicCard'

export function TweetBody({
  tweet,
  blocks,
  music,
  scale,
}: {
  readonly tweet: Tweet
  readonly blocks: ReadonlyArray<TweetBlock>
  readonly music: TweetMusic | null
  readonly scale: PostScale
}) {
  const rich = (tweet.richContent?.blocks.length ?? 0) > 0

  const paragraphs = [
    tweet.title ?? '',
    ...(rich ? [] : (tweet.content ?? '').split(/\n{2,}/)),
  ].flatMap((value) => (value.trim() ? [value.trim()] : []))

  if (paragraphs.length === 0 && blocks.length === 0 && !music) return null

  return (
    <View style={{ gap: 12 }}>
      {keyedParagraphs(paragraphs).map(({ key, text }) => (
        <AppText key={key} selectable style={postText[scale]}>
          {text}
        </AppText>
      ))}
      {blocks.length > 0 ? <TweetBlocks blocks={blocks} scale={scale} /> : null}
      {music ? <TweetMusicCard key={music.entity.id} music={music} /> : null}
    </View>
  )
}
