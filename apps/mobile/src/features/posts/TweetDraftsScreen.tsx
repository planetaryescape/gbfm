import { Match } from 'effect'
import { Stack, useFocusEffect, useRouter } from 'expo-router'
import { useCallback } from 'react'
import { FlatList, View } from 'react-native'

import { loadTweetDrafts } from '@/api/tweetDrafts'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { ListRow } from '@/components/ListRow'
import { LoadingRows } from '@/components/LoadingRows'
import { EmptyState, ErrorState } from '@/components/MessageState'
import { OfflineBanner } from '@/components/OfflineBanner'
import { ScrollScreen } from '@/components/ScrollScreen'
import { signInFor } from '@/navigation/loginIntent'
import { routes } from '@/navigation/routes'
import { useAuthReady } from '@/store/auth'
import { usePagedItems } from '@/store/usePagedItems'
import { useSession, type Session } from '@/store/useSession'
import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

function AccountDrafts({ session }: { readonly session: Session }) {
  const router = useRouter()
  const colors = useThemeColors()
  const load = useCallback((offset: number) => loadTweetDrafts(session, offset), [session])
  const drafts = usePagedItems(load)
  useFocusEffect(drafts.refresh)

  return (
    <FlatList
      style={{ flex: 1, backgroundColor: colors.background }}
      contentContainerStyle={{ padding: spacing.page, gap: 8 }}
      data={drafts.items}
      keyExtractor={(item) => item.id}
      refreshing={drafts.phase === 'loading'}
      onRefresh={drafts.refresh}
      ListHeaderComponent={
        <View style={{ gap: 8 }}>
          <AppText tone='dim'>
            Saved to your account. Only you can see these drafts. Media previews are hidden.
          </AppText>
          <Button label='Open draft on this phone' onPress={() => router.push(routes.compose)} />
          <OfflineBanner onRetry={drafts.refresh} />
        </View>
      }
      renderItem={({ item }) => (
        <ListRow
          title={item.title}
          detail='Private draft'
          onPress={() => router.push({ pathname: routes.compose, params: { edit: item.slug } })}
        />
      )}
      ListEmptyComponent={Match.value(drafts.phase).pipe(
        Match.when('loading', () => <LoadingRows />),
        Match.when('failed', () => (
          <ErrorState title='Drafts did not load' onRetry={drafts.refresh} />
        )),
        Match.orElse(() => (
          <EmptyState
            title='No account drafts yet'
            detail='Save to drafts from the composer to keep one here.'
          />
        )),
      )}
      ListFooterComponent={Match.value(drafts.phase).pipe(
        Match.when('loading-more', () => <LoadingRows count={1} />),
        Match.when('more-failed', () => (
          <ErrorState title='More drafts did not load' onRetry={drafts.loadMore} />
        )),
        Match.when('ready', () =>
          drafts.nextOffset !== null ? (
            <Button label='More drafts' onPress={drafts.loadMore} />
          ) : undefined,
        ),
        Match.orElse(() => undefined),
      )}
    />
  )
}

export function TweetDraftsScreen() {
  const session = useSession()
  const ready = useAuthReady()
  const router = useRouter()

  return (
    <>
      <Stack.Screen options={{ title: 'Tweet drafts' }} />
      {session ? (
        <AccountDrafts session={session} />
      ) : (
        <ScrollScreen>
          {ready ? (
            <EmptyState title='Your private drafts'>
              <Button label='Sign in' onPress={() => router.push(signInFor({ kind: 'drafts' }))} />
            </EmptyState>
          ) : (
            <LoadingRows />
          )}
        </ScrollScreen>
      )}
    </>
  )
}
