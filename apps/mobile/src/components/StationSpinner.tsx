import { useEffect } from 'react'
import { type ColorValue, StyleSheet, View } from 'react-native'
import Animated, {
  cancelAnimation,
  Easing,
  useAnimatedStyle,
  useReducedMotion,
  useSharedValue,
  withDelay,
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

const FRAME_PATH =
  'M142.908 183.3H52.0848C41.3784 183.289 31.1138 179.031 23.5427 171.462C15.9716 163.892 11.7123 153.629 11.6992 142.924V52.0765C11.7107 41.3704 15.9694 31.1062 23.5409 23.5365C31.1123 15.9667 41.3779 11.7098 52.0848 11.7H142.908C153.615 11.7082 163.883 15.9643 171.455 23.5343C179.028 31.1042 183.288 41.3694 183.299 52.0765V142.899C183.293 153.61 179.035 163.88 171.462 171.455C163.889 179.03 153.619 183.29 142.908 183.3ZM52.0848 13.5634C41.871 13.5748 32.0784 17.6353 24.8538 24.8547C17.6292 32.0741 13.5622 41.8634 13.5442 52.0765V142.899C13.5556 153.116 17.6198 162.912 24.8451 170.137C32.0704 177.361 41.8667 181.425 52.0848 181.437H142.908C153.121 181.425 162.914 177.365 170.139 170.145C177.363 162.926 181.43 153.137 181.448 142.924V52.0765C181.437 41.8591 177.373 32.0635 170.147 24.8388C162.922 17.614 153.126 13.5501 142.908 13.5387L52.0848 13.5634Z'

const RIGHT_BRACKET_PATH =
  'M165.966 30.9279C160.91 25.9052 154.093 23.3959 145.516 23.4H101.4V42.4268H139.146C147.607 42.4268 151.837 46.565 151.837 54.8413V139.979C151.837 148.371 147.43 152.567 138.615 152.567H101.4V171.6H145.516C154.093 171.6 160.91 169.126 165.966 164.177C171.022 159.229 173.55 152.396 173.55 143.678V51.5382C173.55 42.8289 171.022 35.9588 165.966 30.9279Z'

const LEFT_BRACKET_PATH =
  'M55.8501 42.4308H93.5992V23.4H49.48C40.91 23.4 34.0947 25.9098 29.0341 30.9294C23.9735 35.949 21.4452 42.8144 21.4492 51.5255V143.673C21.4492 152.384 23.9775 159.218 29.0341 164.176C34.0907 169.133 40.906 171.608 49.48 171.6H93.5992V152.575H56.3941C47.5823 152.575 43.1744 148.379 43.1704 139.985V54.8478C43.1784 46.5698 47.405 42.4308 55.8501 42.4308Z'

const UPPER_BLOCK_PATH = 'M122.85 85.8001V107.25H146.25V85.8001H122.85Z'

const LOWER_BLOCK_PATH = 'M93.5996 122.85H74.0996V146.25H93.5996V122.85Z'

const resolveSize = (size: StationSpinnerSize): number => {
  if (size === 'small') return 20

  if (size === 'large') return 38

  return size
}

const ease = Easing.inOut(Easing.cubic)

export function StationSpinner({ size = 'small', color, accessibilityLabel = 'Loading' }: Props) {
  const colors = useThemeColors()
  const fill = color ?? colors.accent
  const dimension = resolveSize(size)
  const reducedMotion = useReducedMotion()

  const frameOpacity = useSharedValue(0.45)
  const shellScale = useSharedValue(1)
  const upperBlock = useSharedValue(1)
  const lowerBlock = useSharedValue(0.25)

  useEffect(() => {
    if (reducedMotion) {
      shellScale.set(1)
      upperBlock.set(1)
      lowerBlock.set(1)
      frameOpacity.set(
        withRepeat(
          withSequence(
            withTiming(0.45, { duration: 650, easing: ease }),
            withTiming(1, { duration: 650, easing: ease }),
          ),
          -1,
          false,
        ),
      )
    } else {
      frameOpacity.set(
        withRepeat(
          withSequence(
            withTiming(0.85, { duration: 600, easing: ease }),
            withTiming(0.3, { duration: 600, easing: ease }),
          ),
          -1,
          false,
        ),
      )

      shellScale.set(
        withRepeat(
          withSequence(
            withTiming(1.04, { duration: 600, easing: ease }),
            withTiming(0.95, { duration: 600, easing: ease }),
          ),
          -1,
          false,
        ),
      )

      upperBlock.set(
        withRepeat(
          withSequence(
            withTiming(0.18, { duration: 420, easing: ease }),
            withTiming(1, { duration: 420, easing: ease }),
          ),
          -1,
          false,
        ),
      )

      lowerBlock.set(
        withDelay(
          420,
          withRepeat(
            withSequence(
              withTiming(1, { duration: 420, easing: ease }),
              withTiming(0.18, { duration: 420, easing: ease }),
            ),
            -1,
            false,
          ),
        ),
      )
    }

    return () => {
      cancelAnimation(frameOpacity)
      cancelAnimation(shellScale)
      cancelAnimation(upperBlock)
      cancelAnimation(lowerBlock)
    }
  }, [frameOpacity, lowerBlock, reducedMotion, shellScale, upperBlock])

  const frameStyle = useAnimatedStyle(() => ({
    opacity: frameOpacity.value,
  }))

  const shellStyle = useAnimatedStyle(() => ({
    opacity: reducedMotion ? frameOpacity.value : 1,
    transform: [{ scale: shellScale.value }],
  }))

  const upperStyle = useAnimatedStyle(() => ({
    opacity: upperBlock.value,
  }))

  const lowerStyle = useAnimatedStyle(() => ({
    opacity: lowerBlock.value,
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
      <Animated.View style={[StyleSheet.absoluteFill, frameStyle]}>
        <Svg
          width={dimension}
          height={dimension}
          viewBox='0 0 195 195'
          accessibilityElementsHidden
          importantForAccessibility='no-hide-descendants'>
          <Path d={FRAME_PATH} fill={fill} />
        </Svg>
      </Animated.View>

      <Animated.View style={[StyleSheet.absoluteFill, shellStyle]}>
        <Svg
          width={dimension}
          height={dimension}
          viewBox='0 0 195 195'
          accessibilityElementsHidden
          importantForAccessibility='no-hide-descendants'>
          <Path d={LEFT_BRACKET_PATH} fill={fill} />
          <Path d={RIGHT_BRACKET_PATH} fill={fill} />
        </Svg>

        <Animated.View style={[StyleSheet.absoluteFill, upperStyle]}>
          <Svg
            width={dimension}
            height={dimension}
            viewBox='0 0 195 195'
            accessibilityElementsHidden
            importantForAccessibility='no-hide-descendants'>
            <Path d={UPPER_BLOCK_PATH} fill={fill} />
          </Svg>
        </Animated.View>

        <Animated.View style={[StyleSheet.absoluteFill, lowerStyle]}>
          <Svg
            width={dimension}
            height={dimension}
            viewBox='0 0 195 195'
            accessibilityElementsHidden
            importantForAccessibility='no-hide-descendants'>
            <Path d={LOWER_BLOCK_PATH} fill={fill} />
          </Svg>
        </Animated.View>
      </Animated.View>
    </View>
  )
}
