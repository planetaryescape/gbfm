import { useState } from 'react'
import { Pressable, View } from 'react-native'

import type { Tweet } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import type { MenuItem } from '@/components/OverflowMenu'
import { SwipeExclusion } from '@/components/Tweets/SwipeExclusion'
import { TweetAuthor } from '@/components/Tweets/TweetAuthor'
import { TweetBody } from '@/components/Tweets/TweetBody'
import { Glyph } from '@/icons/Glyph'
import { useThemeColors } from '@/theme/colors'
import { controlHeight } from '@/theme/shape'
import { tweetLead } from '@/tweets/postMusic'
import { tagLabel } from '@/tweets/tagText'
import { replyCountLabel, tweetSnippet } from '@/tweets/tweetText'

import { LeadMusic } from './LeadMusic'
import { MusicActions } from './MusicActions'
import { QuietMenu } from './PostMenu'

const LEAD_TEXT_LENGTH = 240

function ReplyAction({ count, onPress }: { readonly count: number; readonly onPress: () => void }) {
  const colors = useThemeColors()

  return (
    <SwipeExclusion>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={count > 0 ? `View ${replyCountLabel(count)}` : 'Reply to this tweet'}
        onPress={onPress}
        style={({ pressed }) => ({
          minWidth: controlHeight,
          minHeight: controlHeight,
          flexDirection: 'row',
          alignItems: 'center',
          justifyContent: 'center',
          gap: 6,
          opacity: pressed ? 0.6 : 1,
        })}>
        <Glyph name='reply' size={20} color={colors.dim} />
        {count > 0 ? (
          <AppText variant='supporting' tone='dim'>
            {count}
          </AppText>
        ) : null}
      </Pressable>
    </SwipeExclusion>
  )
}

export function TweetPost({
  tweet,
  menu,
  onReplies,
}: {
  readonly tweet: Tweet
  readonly menu: ReadonlyArray<MenuItem>
  readonly onReplies?: () => void
}) {
  const [notice, setNotice] = useState('')
  const { music, blocks } = tweetLead(tweet)
  const tags = tweet.tags ?? []
  const short = tweetSnippet(tweet, LEAD_TEXT_LENGTH + 1).length <= LEAD_TEXT_LENGTH

  return (
    <MusicActions music={music} onNotice={setNotice}>
      {({ play, menu: musicMenu }) => (
        <View style={{ gap: 14 }}>
          {music ? <LeadMusic music={music} play={play} /> : null}
          {notice ? (
            <AppText variant='supporting' tone='dim' accessibilityLiveRegion='polite'>
              {notice}
            </AppText>
          ) : null}
          <TweetBody tweet={tweet} blocks={blocks} music={null} scale={short ? 'lead' : 'body'} />
          {tags.length > 0 ? (
            <AppText variant='supporting' tone='dim'>
              {tags.map((tag) => `#${tagLabel(tag)}`).join('  ')}
            </AppText>
          ) : null}
          <TweetAuthor
            creator={tweet.creators?.[0]}
            createdAt={tweet.createdAt}
            trailing={
              <>
                {onReplies ? (
                  <ReplyAction count={tweet.replyCount ?? 0} onPress={onReplies} />
                ) : null}
                <QuietMenu items={[...musicMenu, ...menu]} label='More actions' />
              </>
            }
          />
        </View>
      )}
    </MusicActions>
  )
}
