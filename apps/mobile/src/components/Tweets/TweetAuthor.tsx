import type { ReactNode } from 'react'
import { View } from 'react-native'

import type { Tweet } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import { Avatar } from '@/components/Avatar'
import { formatTweetDate } from '@/tweets/tweetText'

type Creator = NonNullable<Tweet['creators']>[number]

export function TweetAuthor({
  creator,
  createdAt,
  trailing = null,
}: {
  readonly creator: Creator | undefined
  readonly createdAt: string
  readonly trailing?: ReactNode
}) {
  const name = creator?.name ?? 'goosebumps.fm'

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
      <Avatar name={name} uri={creator?.image} size={28} />
      <AppText variant='supporting' tone='dim' numberOfLines={2} style={{ flex: 1 }}>
        {`${name} · ${formatTweetDate(createdAt)}`}
      </AppText>
      {trailing}
    </View>
  )
}
