import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { StationSpinner } from '@/components/StationSpinner'
import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

export function CaughtUp({
  width,
  state,
  onRetry,
}: {
  readonly width: number
  readonly state: 'end' | 'loading' | 'failed'
  readonly onRetry: () => void
}) {
  const colors = useThemeColors()

  return (
    <View
      style={{
        width,
        flex: 1,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 12,
        padding: spacing.page,
      }}>
      {state === 'loading' ? (
        <StationSpinner size='large' color={colors.dim} />
      ) : (
        <>
          <AppText variant='section' style={{ textAlign: 'center' }}>
            {state === 'end' ? "You've reached the first tweet" : "Couldn't load older tweets"}
          </AppText>
          <AppText tone='dim' style={{ textAlign: 'center' }}>
            {state === 'end'
              ? 'That is everything. Go listen to something.'
              : 'Check your connection.'}
          </AppText>
          {state === 'failed' ? <Button label='Try again' onPress={onRetry} /> : null}
        </>
      )}
    </View>
  )
}
