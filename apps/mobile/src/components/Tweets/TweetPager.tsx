import { useAtomValue } from '@effect/atom-react'
import { useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react'
import { FlatList, View } from 'react-native'

import type { Tweet } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import { OfflineBanner } from '@/components/OfflineBanner'
import { confirmReset } from '@/features/posts/confirmReset'
import { haptics } from '@/feedback/haptics'
import { routes } from '@/navigation/routes'
import { useAuthIdentity, useAuthStore } from '@/store/auth'
import { spacing } from '@/theme/shape'
import { jumpMenu } from '@/tweets/jumpMenu'
import { monthOf } from '@/tweets/monthGrid'
import { readReaderPosition } from '@/tweets/readerPosition'
import { useAnchoredFeed } from '@/tweets/useAnchoredFeed'
import { useReaderDiscovery } from '@/tweets/useReaderDiscovery'
import { useReaderJump } from '@/tweets/useReaderJump'
import { useReadingProgress } from '@/tweets/useReadingProgress'
import { checkpoints } from '@/tweets/useTweetReader'

import { CaughtUp } from './CaughtUp'
import { TweetPage } from './TweetPage'
import { TweetsHeader } from './TweetsHeader'
import { TweetsStatus } from './TweetsStatus'
import { useTweetMenu } from './useTweetMenu'

type PageSize = { readonly width: number; readonly height: number }

function Pages({
  tweets,
  size,
  startSlug,
  footer,
  onSettle,
  onEndReached,
}: {
  readonly tweets: ReadonlyArray<Tweet>
  readonly size: PageSize
  readonly startSlug: string | null
  readonly footer: 'end' | 'loading' | 'failed'
  readonly onSettle: (tweet: Tweet) => void
  readonly onEndReached: () => void
}) {
  const router = useRouter()
  const user = useAuthStore((auth) => auth.user)
  const tweetMenu = useTweetMenu()
  const { width, height } = size

  const [start] = useState(() =>
    Math.max(
      0,
      tweets.findIndex((t) => t.slug === startSlug),
    ),
  )

  const index = useRef(start)

  const settleFirst = useEffectEvent(() => {
    const first = tweets[start]

    if (first) onSettle(first)
  })

  useEffect(() => settleFirst(), [])

  const openReplies = (tweet: Tweet) => {
    void haptics.tap()

    if ((tweet.replyCount ?? 0) > 0) router.push(routes.replies(tweet.slug))
    else if (user) router.push({ pathname: routes.compose, params: { reply: tweet.slug } })
    else router.push({ pathname: routes.signIn, params: { reply: tweet.slug } })
  }

  return (
    <FlatList
      data={tweets}
      keyExtractor={(tweet) => tweet.id}
      horizontal
      pagingEnabled
      decelerationRate='fast'
      showsHorizontalScrollIndicator={false}
      initialScrollIndex={start}
      getItemLayout={(_, item) => ({ length: width, offset: width * item, index: item })}
      windowSize={5}
      initialNumToRender={2}
      maxToRenderPerBatch={3}
      onEndReachedThreshold={3}
      onEndReached={onEndReached}
      onMomentumScrollEnd={({ nativeEvent }) => {
        const next = Math.round(nativeEvent.contentOffset.x / width)
        const tweet = tweets[next]

        if (next === index.current || !tweet) return
        index.current = next
        void haptics.select()
        onSettle(tweet)
      }}
      renderItem={({ item }) => (
        <TweetPage
          tweet={item}
          width={width}
          height={height}
          onReplies={() => openReplies(item)}
          menu={[
            { title: 'Open thread', onPress: () => router.push(routes.tweet(item.slug)) },
            ...tweetMenu(item),
          ]}
        />
      )}
      ListFooterComponent={<CaughtUp width={width} state={footer} onRetry={onEndReached} />}
    />
  )
}

export function TweetPager() {
  const identity = useAuthIdentity()

  if (identity === null)
    return (
      <>
        <TweetsHeader />
        <TweetsStatus kind='loading' />
      </>
    )

  return <ReadingSession key={identity} identity={identity} />
}

function ReadingSession({ identity }: { readonly identity: string }) {
  const router = useRouter()
  const sessionToken = useAuthStore((auth) => auth.sessionToken)
  const saved = useAtomValue(checkpoints)

  const [target, setTarget] = useState(() => ({
    slug: saved[identity] ?? readReaderPosition(identity),
    revision: 0,
  }))

  const [current, setCurrent] = useState<Tweet | null>(null)
  const [returnSlug, setReturnSlug] = useState<string | null>(null)
  const shownSlug = useRef(target.slug)
  const slug = current?.slug ?? null
  useFocusEffect(
    useCallback(() => {
      const stored = readReaderPosition(identity)

      if (stored && stored !== shownSlug.current) {
        shownSlug.current = stored
        setTarget((previous) => ({ slug: stored, revision: previous.revision + 1 }))
      }
    }, [identity]),
  )
  const discovery = useReaderDiscovery(sessionToken, slug)
  const visit = useReadingProgress(identity, sessionToken)

  const go = (slug: string | null) =>
    setTarget((previous) => ({ slug, revision: previous.revision + 1 }))

  const latest = () => {
    setReturnSlug((previous) => previous ?? slug)
    go(null)
  }

  const jump = useReaderJump({
    sessionToken,
    current: slug,
    go: (next) => {
      go(next)

      if (next === null) {
        setReturnSlug(null)
        discovery.refresh()
      }
    },
  })

  const items = jumpMenu({
    navigation: discovery.navigation,
    failed: discovery.failed,
    busy: jump.busy,
    newerUnread: discovery.newerUnread,
    returnSlug,
    onGo: go,
    onLatest: latest,
    onRandom: jump.random,
    onMonth: () =>
      router.push({
        pathname: routes.visitMonth,
        params: current ? { from: current.slug, month: monthOf(current.createdAt) } : {},
      }),
    onReset: () => confirmReset(jump.reset),
    onRetry: discovery.refresh,
  })

  return (
    <View style={{ flex: 1 }}>
      <TweetsHeader items={items} newTweets={discovery.newerUnread} />
      {jump.notice ? (
        <AppText
          variant='supporting'
          tone='dim'
          accessibilityLiveRegion='polite'
          style={{ paddingHorizontal: spacing.page, paddingBottom: 8 }}>
          {jump.notice}
        </AppText>
      ) : null}
      <Feed
        key={target.revision}
        sessionToken={sessionToken}
        startSlug={target.slug}
        onRetry={() => go(target.slug)}
        onSettle={(tweet) => {
          setCurrent(tweet)
          shownSlug.current = tweet.slug
          setReturnSlug((previous) => (previous === tweet.slug ? null : previous))
          jump.clearNotice()
          visit(tweet.slug)
        }}
      />
    </View>
  )
}

function Feed({
  sessionToken,
  startSlug,
  onRetry,
  onSettle,
}: {
  readonly sessionToken: string | null
  readonly startSlug: string | null
  readonly onRetry: () => void
  readonly onSettle: (tweet: Tweet) => void
}) {
  const feed = useAnchoredFeed(sessionToken, startSlug)
  const [size, setSize] = useState<PageSize | null>(null)
  const [displayed, setDisplayed] = useState<string | null>(null)

  if (feed.status === 'loading') return <TweetsStatus kind='loading' />

  if (feed.status === 'error')
    return <TweetsStatus kind='error' message="Tweets didn't load" onRetry={onRetry} />

  if (feed.tweets.length === 0) return <TweetsStatus kind='empty' message='No tweets yet' />

  return (
    <>
      <View style={{ paddingHorizontal: spacing.page }}>
        <OfflineBanner detail='New tweets need a connection.' onRetry={feed.loadMore} />
      </View>
      <View
        style={{ flex: 1 }}
        onLayout={({ nativeEvent }) => {
          const { width, height } = nativeEvent.layout
          setSize({ width: Math.round(width), height: Math.round(height) })
        }}>
        {size && size.width > 0 && size.height > 0 ? (
          <Pages
            key={size.width}
            tweets={feed.tweets}
            size={size}
            startSlug={displayed ?? startSlug}
            footer={feed.loadMoreFailed ? 'failed' : feed.hasMore ? 'loading' : 'end'}
            onSettle={(tweet) => {
              setDisplayed(tweet.slug)
              onSettle(tweet)
            }}
            onEndReached={feed.loadMore}
          />
        ) : null}
      </View>
    </>
  )
}
