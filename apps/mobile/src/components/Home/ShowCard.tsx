import { useRouter } from 'expo-router'
import { Pressable, Text, View } from 'react-native'

import type { Show } from '@/api/shows'
import { CachedImage } from '@/components/CachedImage'
import { DraftLabel } from '@/components/DraftLabel'
import { useThemeColors, withAlpha } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

// Fixed geometry, mirrored by the skeleton in ShowsSection, so that
// loading -> loaded never shifts layout.
export const SHOW_CARD_WIDTH = 150

export const SHOW_CARD_HEIGHT = 150 + 8 + 36

export function ShowCard({ show }: { show: Show }) {
  const router = useRouter()
  const colors = useThemeColors()
  const hostNames = show.hosts.map((host) => host.name).join(', ')

  return (
    <Pressable
      accessibilityRole='button'
      onPress={() =>
        router.push({
          pathname: '/show/[slug]',
          params: show.draft ? { slug: show.slug } : { slug: show.slug, title: show.title },
        })
      }
      style={({ pressed }) => ({ width: SHOW_CARD_WIDTH, gap: 8, opacity: pressed ? 0.8 : 1 })}>
      {show.thumbnailUrl && !show.draft ? (
        <CachedImage
          uri={show.thumbnailUrl}
          targetWidth={320}
          style={{
            width: SHOW_CARD_WIDTH,
            height: 150,
            borderRadius: 4,
            borderWidth: 1,
            borderColor: withAlpha(colors.muted, 0.35),
          }}
          resizeMode='cover'
        />
      ) : (
        <View
          style={{
            width: SHOW_CARD_WIDTH,
            height: 150,
            borderRadius: 4,
            borderWidth: 1,
            borderColor: withAlpha(colors.muted, 0.35),
            backgroundColor: colors.surface,
          }}
        />
      )}
      <View style={{ gap: 2, height: 36 }}>
        <Text
          style={{
            color: colors.strong,
            fontFamily: fonts.monoSemiBold,
            fontSize: 14,
            lineHeight: 18,
          }}
          numberOfLines={1}>
          {show.title}
        </Text>
        <Text
          style={{ color: colors.text, fontFamily: fonts.mono, fontSize: 12, lineHeight: 16 }}
          numberOfLines={1}>
          {hostNames}
          {show.draft ? (
            <>
              {' '}
              · <DraftLabel />
            </>
          ) : null}
        </Text>
      </View>
    </Pressable>
  )
}
