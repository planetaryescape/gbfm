import { Pressable, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { CachedImage } from '@/components/CachedImage'
import { StationSpinner } from '@/components/StationSpinner'
import { Glyph } from '@/icons/Glyph'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'
import type { MusicAttachment } from '@/tweets/draft'

const COVER_SIZE = 56

export function ComposerMusicPreview({
  music,
  privatePreview,
  loading,
  onDismiss,
}: {
  readonly music: MusicAttachment | null
  readonly privatePreview: boolean
  readonly loading: boolean
  readonly onDismiss: (() => void) | undefined
}) {
  const colors = useThemeColors()

  if (!music && !loading) return null

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        padding: 10,
        borderRadius: radii.surface,
        backgroundColor: colors.fill,
      }}>
      {!privatePreview && music?.coverImageUrl ? (
        <CachedImage
          uri={music.coverImageUrl}
          targetWidth={160}
          accessibilityLabel={`${music.title} cover`}
          style={{ width: COVER_SIZE, height: COVER_SIZE, borderRadius: radii.artwork }}
        />
      ) : (
        <View
          style={{
            width: COVER_SIZE,
            height: COVER_SIZE,
            borderRadius: radii.artwork,
            backgroundColor: colors.fill,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          {loading ? <StationSpinner size='small' color={colors.dim} /> : null}
        </View>
      )}
      <View style={{ flex: 1, gap: 2 }}>
        {music ? (
          <AppText variant='headline' numberOfLines={2}>
            {music.title}
          </AppText>
        ) : null}
        <AppText variant='supporting' tone='dim'>
          {music ? music.entityType : 'Finding music…'}
        </AppText>
      </View>
      {music && onDismiss ? (
        <Pressable
          accessibilityRole='button'
          accessibilityLabel='Remove music card'
          hitSlop={10}
          onPress={onDismiss}
          style={({ pressed }) => ({
            minWidth: 44,
            minHeight: 44,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.6 : 1,
          })}>
          <Glyph name='close' size={16} color={colors.dim} />
        </Pressable>
      ) : null}
    </View>
  )
}
