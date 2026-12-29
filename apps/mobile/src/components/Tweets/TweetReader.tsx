import { useRouter } from 'expo-router'
import { useState } from 'react'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { HeaderOverflowMenu } from '@/components/OverflowMenu'
import { confirmReset } from '@/features/posts/confirmReset'
import { haptics } from '@/feedback/haptics'
import { routes } from '@/navigation/routes'
import { useAuthStore } from '@/store/auth'
import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'
import { jumpMenu } from '@/tweets/jumpMenu'
import { monthOf } from '@/tweets/monthGrid'
import { useReaderDiscovery } from '@/tweets/useReaderDiscovery'
import { useTweetReader } from '@/tweets/useTweetReader'

import { ReplyBar } from './ReplyBar'
import { TweetDetail } from './TweetDetail'
import { TweetsStatus } from './TweetsStatus'
import { TweetSwipeSurface } from './TweetSwipeSurface'
import { useTweetMenu } from './useTweetMenu'

type Direction = 'older' | 'newer'

function Reader({
  identity,
  sessionToken,
  initialSlug,
}: {
  readonly identity: string
  readonly sessionToken: string | null
  readonly initialSlug: string | undefined
}) {
  const colors = useThemeColors()
  const router = useRouter()
  const user = useAuthStore((auth) => auth.user)
  const tweetMenu = useTweetMenu()
  const reader = useTweetReader(identity, sessionToken, initialSlug)
  const [entering, setEntering] = useState<Direction | null>(null)
  const { screen, navigation } = reader
  const { newerUnread } = useReaderDiscovery(sessionToken, screen?.post.slug ?? null)
  const navigationFailed = reader.navigationStatus === 'error' && reader.status === 'ready'
  const settled = !reader.actionBusy && reader.status === 'ready' && navigation !== null

  const reply = () => {
    if (!screen) return
    void haptics.tap()
    router.push({
      pathname: user ? routes.compose : routes.signIn,
      params: { reply: screen.post.slug },
    })
  }

  const go = (slug: string | null, direction: Direction | null = null) => {
    setEntering(direction)
    reader.go(slug)
  }

  const step = (direction: Direction) => {
    const target = navigation?.[direction]

    if (!target) return
    void haptics.select()
    go(target, direction)
  }

  const items = [
    {
      title: 'Newer tweet',
      disabled: !settled || !navigation?.newer,
      onPress: () => step('newer'),
    },
    {
      title: 'Older tweet',
      disabled: !settled || !navigation?.older,
      onPress: () => step('older'),
    },
    ...jumpMenu({
      navigation,
      failed: reader.navigationStatus === 'error',
      busy: reader.actionBusy,
      newerUnread,
      returnSlug: reader.returnSlug,
      onGo: go,
      onLatest: () => go(null),
      onRandom: () => {
        setEntering(null)
        reader.random()
      },
      onMonth: () =>
        router.push({
          pathname: routes.visitMonth,
          params: screen ? { from: screen.post.slug, month: monthOf(screen.post.createdAt) } : {},
        }),
      onReset: () =>
        confirmReset(() => {
          setEntering(null)
          reader.reset()
        }),
      onRetry: reader.retry,
    }),
  ]

  const feedback = {
    loading: 'Opening the next tweet…',
    error: "Couldn't open that tweet. Your current tweet is still here.",
    ready:
      reader.notice ??
      (reader.progressFailed
        ? "Couldn't save reading progress."
        : navigationFailed
          ? "Couldn't load older and newer tweets."
          : null),
    empty: null,
  }[reader.status]

  const canRetry = reader.status === 'error' || reader.progressFailed || navigationFailed

  return (
    <View style={{ flex: 1, backgroundColor: colors.background }}>
      <HeaderOverflowMenu items={items} label='Jump to' />
      {!screen ? (
        reader.status === 'loading' ? (
          <TweetsStatus kind='loading' />
        ) : reader.status === 'error' ? (
          <TweetsStatus kind='error' message="This tweet didn't load" onRetry={reader.retry} />
        ) : (
          <TweetsStatus kind='empty' message='No tweets yet' />
        )
      ) : (
        <>
          <TweetSwipeSurface
            key={screen.post.slug}
            disabled={!settled}
            pending={reader.status === 'loading'}
            newer={Boolean(navigation?.newer)}
            older={Boolean(navigation?.older)}
            entering={entering}
            onSwipe={step}>
            <TweetDetail
              key={screen.post.id}
              post={screen.post}
              parent={screen.post.parentPostId ? screen.root : null}
              quote={screen.quote}
              replies={screen.replies}
              menu={tweetMenu(screen.post)}
              onOpen={(slug) => router.push(routes.tweet(slug))}
            />
          </TweetSwipeSurface>
          {feedback ? (
            <View
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                paddingHorizontal: spacing.page,
                paddingTop: 8,
              }}>
              <AppText
                variant='supporting'
                tone='dim'
                accessibilityLiveRegion='polite'
                style={{ flex: 1 }}>
                {feedback}
              </AppText>
              {canRetry ? <Button label='Retry' onPress={reader.retry} /> : null}
            </View>
          ) : null}
          <ReplyBar onPress={reply} />
        </>
      )}
    </View>
  )
}

export function TweetReader({ initialSlug }: { readonly initialSlug?: string }) {
  const accountId = useAuthStore((auth) => auth.user?.id ?? 'anonymous')
  const sessionToken = useAuthStore((auth) => auth.sessionToken)

  return (
    <Reader
      key={`${accountId}:${initialSlug ?? 'resume'}`}
      identity={accountId}
      sessionToken={sessionToken}
      initialSlug={initialSlug}
    />
  )
}
