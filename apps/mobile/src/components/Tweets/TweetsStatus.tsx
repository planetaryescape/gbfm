import { Match } from 'effect'
import { View } from 'react-native'

import { LoadingBlock } from '@/components/LoadingRows'
import { EmptyState, ErrorState } from '@/components/MessageState'
import { useIsOffline } from '@/store/useIsOffline'
import { useThemeColors } from '@/theme/colors'
import { radii, spacing } from '@/theme/shape'

type Props =
  | { readonly kind: 'loading' }
  | { readonly kind: 'empty'; readonly message: string }
  | { readonly kind: 'error'; readonly message: string; readonly onRetry: () => void }

function LoadingTweet() {
  const colors = useThemeColors()

  return (
    <View
      accessible
      accessibilityRole='progressbar'
      accessibilityLabel='Loading'
      style={{ gap: 14 }}>
      <View
        style={{ aspectRatio: 7 / 6, borderRadius: radii.artwork, backgroundColor: colors.fill }}
      />
      <LoadingBlock width='46%' height={18} />
      <LoadingBlock width='30%' height={14} />
      <LoadingBlock width='92%' height={20} />
      <LoadingBlock width='64%' height={20} />
    </View>
  )
}

export function TweetsStatus(props: Props) {
  const offline = useIsOffline()

  return (
    <View style={{ flex: 1, paddingHorizontal: spacing.page }}>
      {Match.value(props).pipe(
        Match.when({ kind: 'loading' }, () => <LoadingTweet />),
        Match.when({ kind: 'empty' }, ({ message }) => <EmptyState title={message} />),
        Match.when({ kind: 'error' }, ({ message, onRetry }) => (
          <ErrorState
            title={offline ? "You're offline" : message}
            detail={offline ? 'Tweets need a connection.' : 'Check your connection and try again.'}
            onRetry={onRetry}
          />
        )),
        Match.exhaustive,
      )}
    </View>
  )
}
