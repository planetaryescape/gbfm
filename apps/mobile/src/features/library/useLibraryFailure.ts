import { Match } from 'effect'
import { useRouter } from 'expo-router'
import { useCallback } from 'react'
import { Alert } from 'react-native'

import type { LibraryError } from '@/api/libraryRequest'
import { routes } from '@/navigation/routes'

const messageFor = (error: LibraryError) =>
  Match.value(error).pipe(
    Match.tagsExhaustive({
      LibrarySessionExpired: () => ({
        title: 'Your session expired',
        detail: 'Sign in again to make this change.',
      }),
      LibraryItemMissing: () => ({
        title: 'This is no longer in your library',
        detail: 'It may have been removed on another device.',
      }),
      LibraryConflict: () => ({
        title: 'This changed somewhere else',
        detail: 'Check the latest version, then try again.',
      }),
      LibraryRejected: () => ({
        title: 'That could not be saved',
        detail: 'Check the details, then try again.',
      }),
      LibraryUnavailable: () => ({
        title: 'Could not confirm this change',
        detail: 'Check your connection and refresh your library before trying again.',
      }),
    }),
  )

export function useLibraryFailure() {
  const router = useRouter()

  return useCallback(
    (error: LibraryError) => {
      const { title, detail } = messageFor(error)

      Alert.alert(
        title,
        detail,
        Match.value(error).pipe(
          Match.tag('LibrarySessionExpired', () => [
            { text: 'Not now', style: 'cancel' as const },
            { text: 'Sign in', onPress: () => router.push(routes.signIn) },
          ]),
          Match.orElse(() => [{ text: 'OK' }]),
        ),
      )
    },
    [router],
  )
}
