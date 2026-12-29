import { ListRow } from '@/components/ListRow'

import { tweetLine } from './tweetLine'

export function TweetLineRow({
  tweet,
  onPress,
}: {
  readonly tweet: Parameters<typeof tweetLine>[0]
  readonly onPress: () => void
}) {
  const { title, detail } = tweetLine(tweet)

  return <ListRow title={title} detail={detail} onPress={onPress} />
}
