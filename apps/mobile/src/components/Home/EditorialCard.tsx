import { useRouter } from 'expo-router'
import { Pressable, Text, View } from 'react-native'

import type { EditorialSummary } from '@/api/editorials'
import { CachedImage } from '@/components/CachedImage'
import { useThemeColors, withAlpha } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

export const EDITORIAL_CARD_WIDTH = 248

export const EDITORIAL_CARD_IMAGE_HEIGHT = 140

export const EDITORIAL_CARD_HEIGHT = EDITORIAL_CARD_IMAGE_HEIGHT + 92

export function EditorialCard({ post }: { readonly post: EditorialSummary }) {
  const router = useRouter()
  const colors = useThemeColors()
  const byline = post.creators.map((creator) => creator.name).join(', ')

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`Read ${post.title}`}
      onPress={() => router.push({ pathname: '/editorial/[slug]', params: { slug: post.slug } })}
      style={({ pressed }) => ({
        width: EDITORIAL_CARD_WIDTH,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: withAlpha(colors.muted, 0.35),
        backgroundColor: colors.surface,
        overflow: 'hidden',
        opacity: pressed ? 0.85 : 1,
      })}>
      {post.thumbnailUrl ? (
        <CachedImage
          uri={post.thumbnailUrl}
          targetWidth={480}
          style={{
            width: EDITORIAL_CARD_WIDTH,
            height: EDITORIAL_CARD_IMAGE_HEIGHT,
          }}
          resizeMode='cover'
        />
      ) : (
        <View
          style={{
            width: EDITORIAL_CARD_WIDTH,
            height: EDITORIAL_CARD_IMAGE_HEIGHT,
            backgroundColor: withAlpha(colors.accent, 0.1),
          }}
        />
      )}
      <View style={{ padding: 12, gap: 4, minHeight: 92, justifyContent: 'space-between' }}>
        <View style={{ gap: 4 }}>
          <Text
            style={{
              color: colors.strong,
              fontFamily: fonts.monoSemiBold,
              fontSize: 14,
              lineHeight: 19,
            }}
            numberOfLines={2}>
            {post.title}
          </Text>
          {post.description ? (
            <Text
              style={{
                color: colors.text,
                fontFamily: fonts.mono,
                fontSize: 12,
                lineHeight: 16,
              }}
              numberOfLines={2}>
              {post.description}
            </Text>
          ) : null}
        </View>
        {byline ? (
          <Text
            style={{
              color: colors.muted,
              fontFamily: fonts.mono,
              fontSize: 11,
              lineHeight: 14,
            }}
            numberOfLines={1}>
            {byline}
          </Text>
        ) : null}
      </View>
    </Pressable>
  )
}
