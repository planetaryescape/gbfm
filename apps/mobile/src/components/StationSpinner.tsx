import { useEffect } from 'react'
import { type ColorValue, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withRepeat,
  withSequence,
  withTiming,
} from 'react-native-reanimated'
import Svg, { Path } from 'react-native-svg'

import { useThemeColors } from '@/theme/colors'

export type StationSpinnerSize = 'small' | 'large' | number

type Props = {
  readonly size?: StationSpinnerSize
  readonly color?: ColorValue
  readonly accessibilityLabel?: string
}

const resolveSize = (size: StationSpinnerSize): number => {
  if (size === 'small') return 18

  if (size === 'large') return 32

  return size
}

export function StationSpinner({ size = 'small', color, accessibilityLabel = 'Loading' }: Props) {
  const colors = useThemeColors()
  const stroke = color ?? colors.accent
  const dimension = resolveSize(size)
  const reducedMotion = useReducedMotion()
  const rotation = useSharedValue(0)
  const pulse = useSharedValue(1)

  useEffect(() => {
    if (reducedMotion) {
      rotation.set(0)
      pulse.set(
        withRepeat(
          withSequence(
            withTiming(0.45, { duration: 600, easing: Easing.inOut(Easing.ease) }),
            withTiming(1, { duration: 600, easing: Easing.inOut(Easing.ease) }),
          ),
          -1,
          false,
        ),
      )
    } else {
      pulse.set(1)
      rotation.set(0)
      rotation.set(
        withRepeat(withTiming(360, { duration: 1100, easing: Easing.linear }), -1, false),
      )
    }

    return () => {
      cancelAnimation(rotation)
      cancelAnimation(pulse)
    }
  }, [pulse, reducedMotion, rotation])

  const animatedStyle = useAnimatedStyle(() => ({
    opacity: pulse.value,
    transform: [{ rotate: `${rotation.value}deg` }],
  }))

  return (
    <View
      accessible
      accessibilityRole='progressbar'
      accessibilityLabel={accessibilityLabel}
      style={{
        width: dimension,
        height: dimension,
        alignItems: 'center',
        justifyContent: 'center',
      }}>
      <Animated.View style={animatedStyle}>
        <Svg
          width={dimension}
          height={dimension}
          viewBox='0 0 24 24'
          accessibilityElementsHidden
          importantForAccessibility='no-hide-descendants'>
          <Path
            d='M8 2H16V4H18V6H20V16H18V18H16V20H8V18H6V16H4V6H6V4H8V2Z'
            fill='none'
            stroke={stroke}
            strokeOpacity={0.35}
            strokeWidth={2}
            strokeLinecap='square'
            strokeLinejoin='miter'
          />
          <Path
            d='M12 2H16V4H18V6H20V10'
            fill='none'
            stroke={stroke}
            strokeWidth={2}
            strokeLinecap='square'
            strokeLinejoin='miter'
          />
          <Path
            d='M10 9H14V10H15V14H14V15H10V14H9V10H10V9Z'
            fill='none'
            stroke={stroke}
            strokeWidth={1.75}
            strokeLinecap='square'
            strokeLinejoin='miter'
          />
          <Path d='M11 11H13V13H11Z' fill={stroke} />
        </Svg>
      </Animated.View>
    </View>
  )
}
