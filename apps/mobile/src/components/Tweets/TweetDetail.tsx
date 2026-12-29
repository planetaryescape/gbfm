import { View } from 'react-native'

import type { TweetScreenPost } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import type { MenuItem } from '@/components/OverflowMenu'
import { TweetPost } from '@/features/posts/TweetPost'
import { useThemeColors } from '@/theme/colors'
import { radii, spacing } from '@/theme/shape'
import { replyCountLabel } from '@/tweets/tweetText'

import { ReaderScrollView } from './SwipeExclusion'
import { TweetRow } from './TweetRow'

type Props = {
  readonly post: TweetScreenPost
  readonly parent: TweetScreenPost | null
  readonly quote: TweetScreenPost | null
  readonly replies: ReadonlyArray<TweetScreenPost>
  readonly menu: ReadonlyArray<MenuItem>
  readonly onOpen: (slug: string) => void
}

export function TweetDetail({ post, parent, quote, replies, menu, onOpen }: Props) {
  const colors = useThemeColors()

  return (
    <ReaderScrollView
      contentInsetAdjustmentBehavior='automatic'
      contentContainerStyle={{ flexGrow: 1, padding: spacing.page, gap: 20 }}>
      {parent ? (
        <View>
          <AppText variant='label' tone='dim'>
            Thread start
          </AppText>
          <TweetRow tweet={parent} onOpen={onOpen} />
        </View>
      ) : null}
      <TweetPost tweet={post} menu={menu} />
      {quote ? (
        <View
          style={{
            borderRadius: radii.surface,
            borderWidth: 1,
            borderColor: colors.line,
            paddingHorizontal: 14,
          }}>
          <TweetRow tweet={quote} onOpen={onOpen} divided={false} />
        </View>
      ) : null}
      <View>
        <AppText variant='section'>
          {replies.length > 0 ? replyCountLabel(replies.length) : 'No replies yet'}
        </AppText>
        {replies.map((reply) => (
          <TweetRow key={reply.id} tweet={reply} onOpen={onOpen} />
        ))}
      </View>
    </ReaderScrollView>
  )
}
