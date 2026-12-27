import type { Tweet } from '@/api/tweets'
import { formatTweetDate, tweetSnippet } from '@/tweets/tweetText'

type TweetSource = Pick<Tweet, 'title' | 'content' | 'richContent' | 'creators' | 'createdAt'>

/** Older tweets carry their author's name as the title, which says nothing in a list. */
export const tweetLine = (tweet: TweetSource, now?: Date) => {
  const names = tweet.creators?.map((creator) => creator.name) ?? []
  const title = names.some((name) => name === tweet.title?.trim()) ? null : tweet.title
  const date = formatTweetDate(tweet.createdAt, now)

  return {
    title: tweetSnippet({ ...tweet, title }, 140) || 'Tweet',
    detail: [names.join(', '), date].filter(Boolean).join(', '),
  }
}
