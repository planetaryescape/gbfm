import { formatScrubberTime, scrubberProgress } from '@gbfm/player'
import { Effect } from 'effect'
import type { AccessibilityActionEvent } from 'react-native'
import { Text, View } from 'react-native'

import { haptics } from '@/feedback/haptics'
import { useThemeColors, withAlpha } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

import { useHillScrubberGesture } from './useHillScrubberGesture'

type Props = {
  readonly currentTime: number
  readonly duration: number
  readonly onSeek: (seconds: number) => Promise<void>
}

export function HillScrubber({ currentTime, duration, onSeek }: Props) {
  const colors = useThemeColors()
  const enabled = Number.isFinite(duration) && duration > 0

  const gesture = useHillScrubberGesture({
    currentTime,
    duration,
    onSeek,
    onSeekError: () => {
      Effect.runFork(Effect.logError('Unable to seek audio'))
    },
    onHaptic: () => {
      void haptics.select()
    },
  })

  const position = gesture.position
  const progress = scrubberProgress(position, duration)

  const adjust = (event: AccessibilityActionEvent) => {
    if (!enabled) return

    const increments = new Map([
      ['increment', 15],
      ['decrement', -15],
      ['seekForwardFine', 5],
      ['seekBackwardFine', -5],
    ])

    const increment = increments.get(event.nativeEvent.actionName)

    if (increment === undefined) return
    gesture.adjustBy(increment)
  }

  return (
    <View style={{ gap: 6 }}>
      <View
        testID='hill-scrubber'
        accessible
        accessibilityRole='adjustable'
        accessibilityLabel='Playback position'
        accessibilityHint='Drag or tap to seek. Swipe up or down to seek 15 seconds. Actions offer 5-second seeking.'
        accessibilityState={{ disabled: !enabled }}
        accessibilityValue={{
          min: 0,
          max: enabled ? Math.round(duration) : 0,
          now: enabled ? Math.round(scrubberProgress(position, duration) * duration) : 0,
          text: `${formatScrubberTime(position, duration)} of ${formatScrubberTime(duration, duration)}`,
        }}
        accessibilityActions={[
          { name: 'increment', label: 'Seek forward 15 seconds' },
          { name: 'decrement', label: 'Seek backward 15 seconds' },
          { name: 'seekForwardFine', label: 'Seek forward 5 seconds' },
          { name: 'seekBackwardFine', label: 'Seek backward 5 seconds' },
        ]}
        onAccessibilityAction={adjust}
        onLayout={gesture.onLayout}
        onStartShouldSetResponder={() => enabled}
        onResponderTerminationRequest={() => true}
        onResponderGrant={gesture.start}
        onResponderMove={gesture.move}
        onResponderRelease={gesture.release}
        onResponderTerminate={gesture.cancel}
        style={{
          height: 56,
          justifyContent: 'center',
          paddingHorizontal: 7,
          opacity: enabled ? 1 : 0.4,
        }}>
        <View
          pointerEvents='none'
          style={{ height: 6, borderRadius: 3, backgroundColor: withAlpha(colors.muted, 0.35) }}>
          <View
            style={{
              width: `${progress * 100}%`,
              height: 6,
              borderRadius: 3,
              backgroundColor: colors.accent,
            }}
          />
          <View
            style={{
              position: 'absolute',
              left: `${progress * 100}%`,
              top: -4,
              marginLeft: -7,
              width: 14,
              height: 14,
              borderRadius: 7,
              backgroundColor: colors.accent,
            }}
          />
        </View>
      </View>
      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
        <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 11 }}>
          {formatScrubberTime(position, duration)}
        </Text>
        <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 11 }}>
          {formatScrubberTime(duration, duration)}
        </Text>
      </View>
    </View>
  )
}
