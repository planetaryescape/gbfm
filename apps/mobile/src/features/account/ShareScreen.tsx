import { Effect } from 'effect'
import { type Href, Stack, useFocusEffect, useRouter } from 'expo-router'
import { useCallback, useEffect, useState } from 'react'
import { AppState, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { LoadingRows } from '@/components/LoadingRows'
import { ScrollScreen } from '@/components/ScrollScreen'
import { SettingsRow, SettingsSection } from '@/components/SettingsGroup'
import { routes } from '@/navigation/routes'
import { useAuthReady, useAuthStore } from '@/store/auth'
import { useRequireSignIn } from '@/store/useRequireSignIn'
import { sheetOptions } from '@/theme/navigation'

import { FormError } from './FormMessage'
import type { IncomingShare } from './incomingShare'
import { finishShare, readShare, saveShareToDraft } from './receiveShare'

function ShareSummary({ share }: { readonly share: IncomingShare }) {
  const title = share.title ?? (share.source ? `Link from ${share.source}` : 'Shared text')

  return (
    <View style={{ gap: 2 }}>
      <AppText variant='section' numberOfLines={2}>
        {title}
      </AppText>
      <AppText variant='supporting' tone='dim' numberOfLines={1}>
        {share.title ? (share.source ?? 'Shared text') : (share.url ?? '')}
      </AppText>
    </View>
  )
}

export function ShareScreen() {
  const ready = useAuthReady()
  const identity = useAuthStore((state) => state.user?.id ?? 'guest')
  const [share, setShare] = useState<IncomingShare | null>(null)
  const [error, setError] = useState<string | null>(null)
  const requireSignIn = useRequireSignIn()
  const router = useRouter()

  const receive = useCallback(() => {
    Effect.runSync(
      readShare.pipe(
        Effect.match({
          onSuccess: (received) => {
            setShare(received)
            setError(null)
          },
          onFailure: ({ message }) => {
            setShare(null)
            setError(message)
          },
        }),
      ),
    )
  }, [])

  useFocusEffect(receive)

  useEffect(() => {
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') receive()
    })

    return () => subscription.remove()
  }, [receive])

  const leaveFor = <E extends { readonly message: string }>(
    work: Effect.Effect<void, E>,
    destination: Href,
  ) =>
    Effect.runSync(
      work.pipe(
        Effect.match({
          onSuccess: () => router.replace(destination),
          onFailure: ({ message }) => setError(message),
        }),
      ),
    )

  const openWithLink = (pathname: typeof routes.newReminder | typeof routes.newPileEntry) =>
    requireSignIn(
      () => {
        if (!share?.url) return
        leaveFor(finishShare, {
          pathname,
          params: { url: share.url, ...(share.title ? { title: share.title } : null) },
        })
      },
      { kind: pathname === routes.newPileEntry ? 'share-pile' : 'share-reminder' },
    )

  return (
    <ScrollScreen hasHeader={false}>
      <Stack.Screen options={sheetOptions} />
      <View style={{ gap: 16, paddingTop: 28 }}>
        {share && ready ? (
          <>
            <ShareSummary share={share} />
            <SettingsSection>
              {share.url ? (
                <SettingsRow
                  title="Remind me when it's out"
                  onPress={() => openWithLink(routes.newReminder)}
                />
              ) : null}
              {share.url ? (
                <SettingsRow
                  title='Add to To hear'
                  onPress={() => openWithLink(routes.newPileEntry)}
                />
              ) : null}
              <SettingsRow
                title='Write a tweet about it'
                onPress={() => leaveFor(saveShareToDraft(identity, share.text), routes.compose)}
              />
            </SettingsSection>
          </>
        ) : error ? null : (
          <LoadingRows count={3} />
        )}
        <FormError message={error} />
        {error ? (
          <>
            <Button label='Try again' variant='primary' onPress={receive} />
            <Button label='Open tweet draft' onPress={() => router.replace(routes.compose)} />
          </>
        ) : null}
      </View>
    </ScrollScreen>
  )
}
