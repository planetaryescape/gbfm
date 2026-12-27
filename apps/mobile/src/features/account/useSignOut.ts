import { Effect } from 'effect'
import { Alert } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { useClearAuth } from '@/store/auth'

export const useSignOut = (onSignedOut: () => void) => {
  const clearAuth = useClearAuth()
  const { clearQueue } = useNowPlaying()

  const signOut = () => {
    void Effect.runPromise(
      clearAuth().pipe(
        Effect.tap(() => Effect.sync(clearQueue)),
        Effect.match({
          onSuccess: onSignedOut,
          onFailure: () =>
            Alert.alert(
              'Could not finish signing out',
              'The saved session could not be removed. Please try again.',
            ),
        }),
      ),
    )
  }

  return () =>
    Alert.alert(
      'Sign out?',
      'Your account draft stays on this phone. You can access it when you sign back in.',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Sign out', style: 'destructive', onPress: signOut },
      ],
    )
}
