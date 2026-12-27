import type { MicroPostScreenResponse } from '@gbfm/api/post'
import { Data, Effect, Exit } from 'effect'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import { FlatList, View } from 'react-native'

import { getTweetScreen, type TweetScreenPost } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import { LoadingRows } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { SheetHeader } from '@/features/posts/SheetHeader'
import { haptics } from '@/feedback/haptics'
import { routes } from '@/navigation/routes'
import { useAuthStore } from '@/store/auth'
import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'
import { tweetSnippet } from '@/tweets/tweetText'

import { ReplyBar } from './ReplyBar'
import { TweetRow } from './TweetRow'
import { TweetsStatus } from './TweetsStatus'

type RepliesState =
  | { readonly _tag: 'Loading' }
  | { readonly _tag: 'Failed' }
  | { readonly _tag: 'Ready'; readonly screen: MicroPostScreenResponse }

const RepliesState = Data.taggedEnum<RepliesState>()

const initialState = RepliesState.Loading()

function OriginalTweet({ post }: { readonly post: TweetScreenPost }) {
  const colors = useThemeColors()

  return (
    <View
      style={{
        gap: 2,
        paddingBottom: 14,
        borderBottomWidth: 1,
        borderBottomColor: colors.line,
      }}>
      <AppText variant='supporting' tone='dim'>
        {post.creators?.[0]?.name ?? 'goosebumps.fm'}
      </AppText>
      <AppText variant='headline'>{tweetSnippet(post)}</AppText>
    </View>
  )
}

export function RepliesSheet({ slug }: { readonly slug: string }) {
  const [attempt, setAttempt] = useState(0)

  return <Replies key={attempt} slug={slug} onRetry={() => setAttempt((value) => value + 1)} />
}

function Replies({ slug, onRetry }: { readonly slug: string; readonly onRetry: () => void }) {
  const colors = useThemeColors()
  const router = useRouter()
  const user = useAuthStore((auth) => auth.user)
  const [state, setState] = useState<RepliesState>(initialState)

  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController()

      void Effect.runPromiseExit(getTweetScreen(slug).pipe(Effect.timeout('15 seconds')), {
        signal: controller.signal,
      }).then((exit) => {
        if (controller.signal.aborted) return
        setState(
          Exit.isSuccess(exit)
            ? RepliesState.Ready({ screen: exit.value })
            : (current) => (RepliesState.$is('Ready')(current) ? current : RepliesState.Failed()),
        )
      })

      return () => controller.abort()
    }, [slug]),
  )

  const reply = () => {
    void haptics.tap()
    router.push({ pathname: user ? routes.compose : routes.signIn, params: { reply: slug } })
  }

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <SheetHeader title='Replies' />
      <View style={{ paddingHorizontal: spacing.page }}>
        <OfflineBanner detail='Replies need a connection.' onRetry={onRetry} />
      </View>
      {RepliesState.$match(state, {
        Loading: () => (
          <View style={{ flex: 1, paddingHorizontal: spacing.page }}>
            <LoadingRows />
          </View>
        ),
        Failed: () => <TweetsStatus kind='error' message="Replies didn't load" onRetry={onRetry} />,
        Ready: ({ screen }) => (
          <FlatList
            data={screen.replies}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingHorizontal: spacing.page, paddingBottom: 16 }}
            ListHeaderComponent={<OriginalTweet post={screen.post} />}
            renderItem={({ item }) => (
              <TweetRow tweet={item} onOpen={(target) => router.replace(routes.tweet(target))} />
            )}
            ListEmptyComponent={<EmptyState title='No replies yet' detail='Write the first one.' />}
          />
        ),
      })}
      <ReplyBar onPress={reply} />
    </View>
  )
}
