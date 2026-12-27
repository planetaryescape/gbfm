import { formatScrubberTime, scrubberProgress } from '@gbfm/player'
import { Effect } from 'effect'
import { type AccessibilityActionEvent, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { haptics } from '@/feedback/haptics'
import { useThemeColors } from '@/theme/colors'
import { controlHeight, radii } from '@/theme/shape'

import { useScrubberGesture } from './useScrubberGesture'

type Props = {
  readonly currentTime: number
  readonly duration: number
  readonly onSeek: (seconds: number) => Promise<void>
}

const increments: ReadonlyMap<string, number> = new Map([
  ['increment', 15],
  ['decrement', -15],
  ['seekForwardFine', 5],
  ['seekBackwardFine', -5],
])

const railInset = 7

export function Scrubber({ currentTime, duration, onSeek }: Props) {
  const colors = useThemeColors()
  const enabled = Number.isFinite(duration) && duration > 0

  const gesture = useScrubberGesture({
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

  const { position } = gesture
  const progress = scrubberProgress(position, duration)

  const adjust = (event: AccessibilityActionEvent) => {
    const increment = increments.get(event.nativeEvent.actionName)

    if (enabled && increment !== undefined) gesture.adjustBy(increment)
  }

  return (
    <View>
      <View
        testID='player-scrubber'
        accessible
        accessibilityRole='adjustable'
        accessibilityLabel='Playback position'
        accessibilityHint='Drag or tap to seek. Swipe up or down to seek 15 seconds. Actions offer 5-second seeking.'
        accessibilityState={{ disabled: !enabled }}
        accessibilityValue={{
          min: 0,
          max: enabled ? Math.round(duration) : 0,
          now: enabled ? Math.round(progress * duration) : 0,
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
          height: controlHeight,
          justifyContent: 'center',
          marginHorizontal: -railInset,
          paddingHorizontal: railInset,
          opacity: enabled ? 1 : 0.5,
        }}>
        <View
          pointerEvents='none'
          style={{
            height: gesture.dragging ? 8 : 4,
            borderRadius: radii.round,
            overflow: 'hidden',
            backgroundColor: colors.line,
          }}>
          <View
            style={{ width: `${progress * 100}%`, height: '100%', backgroundColor: colors.ink }}
          />
        </View>
      </View>
      <View
        accessibilityElementsHidden
        importantForAccessibility='no-hide-descendants'
        style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: -12 }}>
        <AppText variant='timestamp' tone='dim' maxFontSizeMultiplier={1.6}>
          {formatScrubberTime(position, position)}
        </AppText>
        <AppText variant='timestamp' tone='dim' maxFontSizeMultiplier={1.6}>
          {enabled ? `-${formatScrubberTime(duration - position, duration - position)}` : '--:--'}
        </AppText>
      </View>
    </View>
  )
}
