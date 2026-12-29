import type { MicroPostScreenResponse } from '@gbfm/api/post'
import { Data, Effect, Exit, Match } from 'effect'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useState } from 'react'
import { FlatList, View } from 'react-native'

import { getRepliesPage, getTweetScreen, type TweetScreenPost } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { LoadingRows } from '@/components/LoadingRows'
import { EmptyState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { SheetHeader } from '@/features/posts/SheetHeader'
import { haptics } from '@/feedback/haptics'
import { routes } from '@/navigation/routes'
import { useAuthStore } from '@/store/auth'
import { usePagedItems } from '@/store/usePagedItems'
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

  return (
    <Replies
      key={`${slug}:${attempt}`}
      slug={slug}
      onRetry={() => setAttempt((value) => value + 1)}
    />
  )
}

function Replies({ slug, onRetry }: { readonly slug: string; readonly onRetry: () => void }) {
  const colors = useThemeColors()
  const router = useRouter()
  const user = useAuthStore((auth) => auth.user)
  const [state, setState] = useState<RepliesState>(initialState)
  const load = useCallback((offset: number) => getRepliesPage(slug, offset), [slug])
  const replies = usePagedItems(load)
  useFocusEffect(replies.refresh)

  useFocusEffect(
    useCallback(() => {
      const controller = new AbortController()

      void Effect.runPromiseExit(getTweetScreen(slug, 'main').pipe(Effect.timeout('15 seconds')), {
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
            data={replies.items}
            keyExtractor={(item) => item.id}
            contentContainerStyle={{ paddingHorizontal: spacing.page, paddingBottom: 16 }}
            ListHeaderComponent={<OriginalTweet post={screen.post} />}
            renderItem={({ item }) => (
              <TweetRow tweet={item} onOpen={(target) => router.replace(routes.tweet(target))} />
            )}
            ListEmptyComponent={Match.value(replies.phase).pipe(
              Match.when('loading', () => <LoadingRows />),
              Match.when('failed', () => (
                <TweetsStatus
                  kind='error'
                  message="Replies didn't load"
                  onRetry={replies.refresh}
                />
              )),
              Match.orElse(() => (
                <EmptyState title='No replies yet' detail='Write the first one.' />
              )),
            )}
            onEndReached={() => {
              if (replies.phase === 'ready') replies.loadMore()
            }}
            ListFooterComponent={Match.value(replies.phase).pipe(
              Match.when('loading-more', () => <LoadingRows count={1} />),
              Match.when('more-failed', () => (
                <TweetsStatus
                  kind='error'
                  message="More replies didn't load"
                  onRetry={replies.loadMore}
                />
              )),
              Match.when('ready', () =>
                replies.nextOffset !== null ? (
                  <Button label='More replies' onPress={replies.loadMore} />
                ) : undefined,
              ),
              Match.orElse(() => undefined),
            )}
          />
        ),
      })}
      <ReplyBar onPress={reply} />
    </View>
  )
}
