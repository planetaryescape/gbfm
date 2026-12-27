import { Pressable, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { SwipeExclusion } from '@/components/Tweets/SwipeExclusion'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'
import type { MusicEmbed } from '@/tweets/postMusic'
import { keyedContent } from '@/tweets/tweetContent'

export function SpotlightMusicCard({
  block,
  compact,
  selected,
  onSelect,
}: {
  readonly block: MusicEmbed
  readonly compact: boolean
  readonly selected: boolean
  readonly onSelect: () => void
}) {
  const colors = useThemeColors()
  const { music, blurb, showTracks } = block

  return (
    <View style={{ flex: compact ? 1 : undefined, gap: 8 }}>
      <SwipeExclusion>
        <Pressable
          accessibilityRole='button'
          accessibilityLabel={`Select ${music.title}, ${music.artists.join(', ')}`}
          accessibilityHint='Chooses the record for the play control below'
          accessibilityState={{ selected }}
          onPress={onSelect}
          style={({ pressed }) => ({
            minHeight: 76,
            flexDirection: compact ? 'column' : 'row',
            alignItems: compact ? 'flex-start' : 'center',
            gap: 10,
            padding: 10,
            borderWidth: 1,
            borderColor: selected ? colors.ink : 'transparent',
            borderRadius: radii.surface,
            backgroundColor: colors.fill,
            opacity: pressed ? 0.6 : 1,
          })}>
          <Artwork
            slug={music.entityId ?? music.canonicalUrl}
            thumbnailUrl={music.imageUrl}
            size={56}
          />
          <View style={{ flex: compact ? undefined : 1, gap: 2 }}>
            <AppText variant='headline'>{music.title}</AppText>
            {music.artists.length > 0 ? (
              <AppText variant='supporting' tone='dim'>
                {music.artists.join(', ')}
              </AppText>
            ) : null}
          </View>
        </Pressable>
      </SwipeExclusion>
      {blurb ? <AppText>{blurb}</AppText> : null}
      {showTracks
        ? keyedContent(music.tracks).map(({ item, key }) => (
            <AppText key={key} variant='supporting'>
              {item.title}
            </AppText>
          ))
        : null}
    </View>
  )
}
