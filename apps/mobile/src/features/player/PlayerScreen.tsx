import { Stack } from 'expo-router'
import { View } from 'react-native'
import { GestureHandlerRootView } from 'react-native-gesture-handler'
import Animated, { interpolate, useAnimatedStyle, useSharedValue } from 'react-native-reanimated'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { GlassRoundButton } from '@/components/GlassButton'
import { EmptyState } from '@/components/MessageState'
import { Screen } from '@/components/Screen'
import { spacing } from '@/theme/shape'

import { canOpenTracklist } from './mixTracks'
import { PlayerFooter } from './PlayerFooter'
import { PlayerHeader } from './PlayerHeader'
import { PlayerStage } from './PlayerStage'
import { SaveNotice } from './SaveNotice'
import { Scrubber } from './Scrubber'
import { TracklistView } from './TracklistView'
import { TransportControls } from './TransportControls'
import { useCollapsePlayer } from './useCollapsePlayer'
import { usePlayerMenu } from './usePlayerMenu'
import { type PlayerMix, usePlayerMix } from './usePlayerMix'
import { useTracklistTransition } from './useTracklistTransition'
import { useTrackSkip } from './useTrackSkip'

const page = {
  flex: 1,
  width: '100%',
  maxWidth: 560,
  alignSelf: 'center',
  paddingHorizontal: spacing.page,
} as const

function Player({ mix, onCollapse }: { readonly mix: PlayerMix; readonly onCollapse: () => void }) {
  const { currentTime, duration, seekTo } = useNowPlaying()
  const skip = useTrackSkip(mix.tracks)
  const menu = usePlayerMenu(mix)
  const hasTracklist = canOpenTracklist(mix.mixTracks)
  const transition = useTracklistTransition(hasTracklist)
  const { open, progress, setOpen } = transition
  const footerHeight = useSharedValue(0)

  const controlsStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: progress.get() * footerHeight.get() }],
  }))

  const footerStyle = useAnimatedStyle(() => ({
    opacity: interpolate(progress.get(), [0, 0.4], [1, 0], 'clamp'),
  }))

  return (
    <View style={page} onAccessibilityEscape={() => (open ? setOpen(false) : onCollapse())}>
      <Stack.Screen options={{ gestureEnabled: !open }} />
      <PlayerHeader
        title={mix.mixTitle}
        isPrivate={mix.isPrivate}
        items={menu.items}
        onCollapse={onCollapse}
      />
      <PlayerStage mix={mix} transition={transition} overlap={footerHeight}>
        <TracklistView
          mixTracks={mix.mixTracks}
          currentIndex={mix.currentIndex}
          duration={duration}
          open={open}
          onJump={skip.jumpTo}
          onRetry={mix.retry}
        />
      </PlayerStage>
      <Animated.View style={controlsStyle}>
        <SaveNotice notice={menu.notice} />
        <Scrubber
          key={mix.track.id}
          currentTime={currentTime}
          duration={duration}
          onSeek={seekTo}
        />
        <TransportControls
          canGoBack={skip.canGoBack}
          canGoNext={skip.canGoNext}
          onBack={skip.goBack}
          onNext={skip.goNext}
        />
      </Animated.View>
      <Animated.View
        accessibilityElementsHidden={open}
        importantForAccessibility={open ? 'no-hide-descendants' : 'auto'}
        pointerEvents={open ? 'none' : 'auto'}
        onLayout={({ nativeEvent }) => footerHeight.set(nativeEvent.layout.height)}
        style={footerStyle}>
        <PlayerFooter
          nextTitle={mix.nextTitle}
          onOpenTracklist={hasTracklist ? () => setOpen(true) : null}
        />
      </Animated.View>
    </View>
  )
}

export function PlayerScreen() {
  const mix = usePlayerMix()
  const collapse = useCollapsePlayer()

  return (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <Screen>
        {mix ? (
          <Player mix={mix} onCollapse={collapse} />
        ) : (
          <View style={page}>
            <View style={{ alignItems: 'flex-end', paddingVertical: 10 }}>
              <GlassRoundButton symbol='collapse' label='Close player' onPress={collapse} />
            </View>
            <EmptyState title='Nothing playing' detail='Pick a mix from Home to start listening.' />
          </View>
        )}
      </Screen>
    </GestureHandlerRootView>
  )
}
