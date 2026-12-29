import { ScrollView } from 'react-native'

import type { Tweet } from '@/api/tweets'
import type { MenuItem } from '@/components/OverflowMenu'
import { TweetPost } from '@/features/posts/TweetPost'
import { spacing } from '@/theme/shape'

export function TweetPage({
  tweet,
  width,
  height,
  menu,
  onReplies,
}: {
  readonly tweet: Tweet
  readonly width: number
  readonly height: number
  readonly menu: ReadonlyArray<MenuItem>
  readonly onReplies: () => void
}) {
  return (
    <ScrollView
      style={{ width, height }}
      contentContainerStyle={{ paddingHorizontal: spacing.page, paddingBottom: spacing.section }}>
      <TweetPost tweet={tweet} menu={menu} onReplies={onReplies} />
    </ScrollView>
  )
}
