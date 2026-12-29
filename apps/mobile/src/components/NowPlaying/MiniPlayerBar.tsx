import { useRouter } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'
import { DynamicColorIOS as dynamicColorIOS, Platform, Pressable, View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AppText } from '@/components/AppText'
import { StationSpinner } from '@/components/StationSpinner'
import { Symbol } from '@/components/Symbol'
import { PlayerArtwork } from '@/features/player/PlayerArtwork'
import { usePlayerMix } from '@/features/player/usePlayerMix'
import { routes } from '@/navigation/routes'
import { darkTokens, lightTokens, useThemeColors } from '@/theme/colors'
import { controlHeight, radii } from '@/theme/shape'

export function MiniPlayerBar() {
  const { isPlaying, isBuffering, isLoaded, togglePlayback } = useNowPlaying()
  const mix = usePlayerMix()
  const router = useRouter()
  const colors = useThemeColors()
  const isInline = NativeTabs.BottomAccessory.usePlacement() === 'inline'

  if (!mix) return null

  const ink =
    Platform.OS === 'ios'
      ? dynamicColorIOS({ dark: darkTokens.ink, light: lightTokens.ink })
      : colors.ink

  const isLoading = isBuffering || !isLoaded
  const name = [mix.title, mix.artist].filter(Boolean).join(', ')

  return (
    <View
      style={{
        flex: 1,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 4,
        paddingLeft: 8,
        paddingRight: 4,
      }}>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={`Open player: ${name}`}
        onPress={() => router.push(routes.player)}
        style={{
          flex: 1,
          alignSelf: 'stretch',
          flexDirection: 'row',
          alignItems: 'center',
          gap: 10,
        }}>
        <PlayerArtwork
          title={mix.track.title}
          {...mix.artwork}
          size={isInline ? 28 : 34}
          radius={radii.round}
        />
        <AppText
          variant='label'
          numberOfLines={1}
          maxFontSizeMultiplier={1.3}
          style={{ flex: 1, color: ink }}>
          {mix.title}
          {mix.artist ? (
            <AppText variant='supporting' maxFontSizeMultiplier={1.3} style={{ color: ink }}>
              {` ${mix.artist}`}
            </AppText>
          ) : null}
        </AppText>
      </Pressable>
      <Pressable
        accessibilityRole='button'
        accessibilityLabel={isLoading ? 'Loading' : isPlaying ? 'Pause' : 'Play'}
        accessibilityState={{ busy: isLoading }}
        onPress={togglePlayback}
        style={{
          width: controlHeight,
          height: controlHeight,
          alignItems: 'center',
          justifyContent: 'center',
        }}>
        {isLoading ? (
          <StationSpinner size='small' color={ink} />
        ) : (
          <Symbol name={isPlaying ? 'pause' : 'play'} size={20} color={ink} />
        )}
      </Pressable>
    </View>
  )
}
