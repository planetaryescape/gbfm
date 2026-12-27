import { Pressable, View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AppText } from '@/components/AppText'
import { useIsOffline } from '@/store/useIsOffline'
import { controlHeight } from '@/theme/shape'

export function PlayerFooter({
  nextTitle,
  onOpenTracklist,
}: {
  readonly nextTitle: string | null
  readonly onOpenTracklist: (() => void) | null
}) {
  const { isBuffering, isLoaded } = useNowPlaying()
  const isStalled = useIsOffline() && (isBuffering || !isLoaded)

  const message = isStalled
    ? "You're offline. Mixes need a connection."
    : nextTitle
      ? `Next: ${nextTitle}`
      : ''

  return (
    <View
      style={{
        minHeight: controlHeight,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 16,
      }}>
      <AppText
        variant='supporting'
        tone='dim'
        accessibilityLiveRegion={isStalled ? 'polite' : 'none'}
        numberOfLines={isStalled ? 2 : 1}
        maxFontSizeMultiplier={1.6}
        style={{ flex: 1 }}>
        {message}
      </AppText>
      {onOpenTracklist ? (
        <Pressable
          accessibilityRole='button'
          accessibilityHint='Shows every track in this mix'
          onPress={onOpenTracklist}
          style={({ pressed }) => ({
            minHeight: controlHeight,
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}>
          <AppText variant='label' maxFontSizeMultiplier={1.6}>
            Tracklist
          </AppText>
        </Pressable>
      ) : null}
    </View>
  )
}
