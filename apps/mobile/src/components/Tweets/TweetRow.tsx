import { Pressable, View } from 'react-native'

import type { Tweet } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import { useThemeColors } from '@/theme/colors'
import { controlHeight } from '@/theme/shape'
import { containsMusic } from '@/tweets/tweetContent'
import { formatTweetDate, replyCountLabel } from '@/tweets/tweetText'

import { SwipeExclusion } from './SwipeExclusion'
import { TweetBody } from './TweetBody'

export function TweetRow({
  tweet,
  onOpen,
  divided = true,
}: {
  readonly tweet: Tweet
  readonly onOpen: (slug: string) => void
  readonly divided?: boolean
}) {
  const colors = useThemeColors()
  const replyCount = tweet.replyCount ?? 0
  const name = tweet.creators?.[0]?.name ?? 'goosebumps.fm'
  const blocks = tweet.richContent?.blocks ?? []
  const music = tweet.music && !containsMusic(blocks, tweet.music.entity.id) ? tweet.music : null

  const meta = [formatTweetDate(tweet.createdAt), replyCount > 0 ? replyCountLabel(replyCount) : '']
    .filter(Boolean)
    .join(' · ')

  return (
    <View
      style={{
        gap: 4,
        paddingBottom: 14,
        borderBottomWidth: divided ? 1 : 0,
        borderBottomColor: colors.line,
      }}>
      <SwipeExclusion>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={`Open tweet by ${name}, ${meta}`}
          onPress={() => onOpen(tweet.slug)}
          style={({ pressed }) => ({
            minHeight: controlHeight,
            flexDirection: 'row',
            alignItems: 'flex-end',
            gap: 8,
            opacity: pressed ? 0.6 : 1,
          })}>
          <AppText variant='caption' tone='dim' style={{ flex: 1 }}>
            {name}
          </AppText>
          <AppText variant='caption' tone='dim'>
            {meta}
          </AppText>
        </Pressable>
      </SwipeExclusion>
      <TweetBody tweet={tweet} blocks={blocks} music={music} scale='supporting' />
    </View>
  )
}
