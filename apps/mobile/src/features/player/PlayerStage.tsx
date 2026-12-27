import type { ReactNode } from 'react'
import { Pressable, StyleSheet, View } from 'react-native'
import { GestureDetector } from 'react-native-gesture-handler'
import Animated, {
  Extrapolation,
  interpolate,
  type SharedValue,
  useAnimatedStyle,
  useSharedValue,
} from 'react-native-reanimated'

import { AppText } from '@/components/AppText'
import { radii } from '@/theme/shape'

import { PlayerArtwork } from './PlayerArtwork'
import type { PlayerMix } from './usePlayerMix'
import type { TracklistTransition } from './useTracklistTransition'

const SMALL_ARTWORK = 90

const SMALL_RADIUS = 14

const TITLE_GAP = 24

const LIST_GAP = 14

export function PlayerStage({
  mix,
  transition,
  overlap,
  children,
}: {
  readonly mix: PlayerMix
  readonly transition: TracklistTransition
  readonly overlap: SharedValue<number>
  readonly children: ReactNode
}) {
  const { open, progress, pull, setOpen } = transition
  const stage = useSharedValue({ width: 0, height: 0 })
  const titleHeight = useSharedValue(0)

  const fullSize = () => {
    'worklet'
    const { width, height } = stage.get()

    return Math.max(SMALL_ARTWORK, Math.min(width, height - titleHeight.get() - TITLE_GAP))
  }

  const artworkStyle = useAnimatedStyle(() => {
    const { width } = stage.get()

    if (width === 0) return { opacity: 0 }

    const full = fullSize()
    const scale = interpolate(progress.get(), [0, 1], [full, SMALL_ARTWORK]) / width
    const radius = interpolate(progress.get(), [0, 1], [radii.artwork, SMALL_RADIUS])

    return {
      opacity: 1,
      borderRadius: radius / scale,
      transform: [
        { translateX: interpolate(progress.get(), [0, 1], [(width - full) / 2, 0]) },
        { scale },
      ],
    }
  })

  const titleStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0, 0.4], [1, 0], Extrapolation.CLAMP),
    transform: [{ translateY: fullSize() + TITLE_GAP }],
  }))

  const listStyle = useAnimatedStyle(() => ({
    bottom: -overlap.get(),
    opacity: interpolate(progress.get(), [0.5, 1], [0, 1], Extrapolation.CLAMP),
    transform: [{ translateY: interpolate(progress.get(), [0, 1], [48, 0]) }],
  }))

  return (
    <View
      style={{ flex: 1 }}
      onLayout={({ nativeEvent: { layout } }) =>
        stage.set({ width: layout.width, height: layout.height })
      }>
      <GestureDetector gesture={pull}>
        <View collapsable={false} style={StyleSheet.absoluteFill}>
          <Animated.View
            style={[
              { width: '100%', overflow: 'hidden', transformOrigin: 'top left' },
              artworkStyle,
            ]}>
            <Pressable
              accessibilityRole={open ? 'button' : 'image'}
              accessibilityLabel={open ? 'Close tracklist' : `Artwork for ${mix.mixTitle}`}
              onPress={open ? () => setOpen(false) : undefined}>
              <PlayerArtwork title={mix.track.title} {...mix.artwork} radius={0} />
            </Pressable>
          </Animated.View>
          <Animated.View
            accessibilityElementsHidden={open}
            importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
            pointerEvents='none'
            onLayout={({ nativeEvent }) => titleHeight.set(nativeEvent.layout.height)}
            style={[{ position: 'absolute', top: 0, left: 0, right: 0, gap: 2 }, titleStyle]}>
            <AppText variant='title' numberOfLines={2} maxFontSizeMultiplier={1.6}>
              {mix.title}
            </AppText>
            {mix.artist ? (
              <AppText tone='dim' numberOfLines={1} maxFontSizeMultiplier={1.6}>
                {mix.artist}
              </AppText>
            ) : null}
          </Animated.View>
        </View>
      </GestureDetector>
      <Animated.View
        accessibilityElementsHidden={!open}
        importantForAccessibility={open ? 'auto' : 'no-hide-descendants'}
        pointerEvents={open ? 'auto' : 'none'}
        style={[
          { position: 'absolute', top: SMALL_ARTWORK + LIST_GAP, left: 0, right: 0 },
          listStyle,
        ]}>
        {children}
      </Animated.View>
    </View>
  )
}
