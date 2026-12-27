import type { ReactNode } from 'react'
import { Pressable, View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { StationSpinner } from '@/components/StationSpinner'
import { Symbol } from '@/components/Symbol'
import { useThemeColors } from '@/theme/colors'

function ControlButton({
  label,
  onPress,
  disabled = false,
  busy = false,
  children,
}: {
  readonly label: string
  readonly onPress: () => void
  readonly disabled?: boolean
  readonly busy?: boolean
  readonly children: ReactNode
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => ({
        width: 72,
        height: 72,
        alignItems: 'center',
        justifyContent: 'center',
        opacity: disabled ? 0.35 : pressed ? 0.6 : 1,
      })}>
      {children}
    </Pressable>
  )
}

export function TransportControls({
  canGoBack,
  canGoNext,
  onBack,
  onNext,
}: {
  readonly canGoBack: boolean
  readonly canGoNext: boolean
  readonly onBack: () => void
  readonly onNext: () => void
}) {
  const { isPlaying, isBuffering, togglePlayback } = useNowPlaying()
  const colors = useThemeColors()

  return (
    <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 20 }}>
      <ControlButton label='Previous track' disabled={!canGoBack} onPress={onBack}>
        <Symbol name='previous' size={30} color={colors.ink} />
      </ControlButton>
      <ControlButton
        label={isBuffering ? 'Loading' : isPlaying ? 'Pause' : 'Play'}
        busy={isBuffering}
        onPress={togglePlayback}>
        {isBuffering ? (
          <StationSpinner size='large' color={colors.ink} />
        ) : (
          <Symbol name={isPlaying ? 'pause' : 'play'} size={44} color={colors.ink} />
        )}
      </ControlButton>
      <ControlButton label='Next track' disabled={!canGoNext} onPress={onNext}>
        <Symbol name='next' size={30} color={colors.ink} />
      </ControlButton>
    </View>
  )
}
