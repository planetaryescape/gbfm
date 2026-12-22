import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { useEffect } from 'react'
import { Pressable, ScrollView, Text, View } from 'react-native'

import { prefetchEditorial, type EditorialSummary } from '@/api/editorials'
import {
  EDITORIAL_CARD_HEIGHT,
  EDITORIAL_CARD_IMAGE_HEIGHT,
  EDITORIAL_CARD_WIDTH,
  EditorialCard,
} from '@/components/Home/EditorialCard'
import { editorialSummariesAtom } from '@/store/atoms/editorials'
import { useThemeColors, withAlpha } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

function EditorialCardSkeleton() {
  const colors = useThemeColors()

  return (
    <View
      style={{
        width: EDITORIAL_CARD_WIDTH,
        borderRadius: 4,
        borderWidth: 1,
        borderColor: withAlpha(colors.muted, 0.25),
        backgroundColor: colors.surface,
        overflow: 'hidden',
      }}>
      <View
        style={{
          width: EDITORIAL_CARD_WIDTH,
          height: EDITORIAL_CARD_IMAGE_HEIGHT,
          backgroundColor: withAlpha(colors.accent, 0.1),
        }}
      />
      <View style={{ padding: 12, gap: 8, height: 92, justifyContent: 'center' }}>
        <View
          style={{
            height: 12,
            width: '78%',
            borderRadius: 2,
            backgroundColor: withAlpha(colors.accent, 0.2),
          }}
        />
        <View
          style={{
            height: 10,
            width: '55%',
            borderRadius: 2,
            backgroundColor: withAlpha(colors.accent, 0.14),
          }}
        />
      </View>
    </View>
  )
}

export function EditorialSection() {
  const result = useAtomValue(editorialSummariesAtom)
  const refresh = useAtomRefresh(editorialSummariesAtom)
  const colors = useThemeColors()

  const latestSlug = AsyncResult.isSuccess(result) ? result.value[0]?.slug : undefined

  useEffect(() => {
    if (latestSlug) prefetchEditorial(latestSlug)
  }, [latestSlug])

  return (
    <View style={{ gap: 12 }}>
      <Text
        style={{
          color: colors.muted,
          fontFamily: fonts.monoSemiBold,
          fontSize: 12,
          letterSpacing: 1.5,
          textTransform: 'uppercase',
        }}>
        Editorial
      </Text>
      {AsyncResult.isSuccess(result) && result.value.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -20 }}
          contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
          {result.value.map((post: EditorialSummary) => (
            <EditorialCard key={post.id} post={post} />
          ))}
        </ScrollView>
      ) : AsyncResult.isSuccess(result) ? null : AsyncResult.isInitial(result) ||
        AsyncResult.isWaiting(result) ? (
        <ScrollView
          horizontal
          scrollEnabled={false}
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -20 }}
          contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
          {['a', 'b'].map((key) => (
            <EditorialCardSkeleton key={key} />
          ))}
        </ScrollView>
      ) : (
        <Pressable
          accessibilityRole='button'
          onPress={refresh}
          style={({ pressed }) => ({
            height: EDITORIAL_CARD_HEIGHT,
            borderWidth: 1,
            borderColor: withAlpha(colors.muted, 0.35),
            borderRadius: 4,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}>
          <Text style={{ color: colors.text, fontFamily: fonts.mono, fontSize: 13 }}>
            couldn&apos;t load editorial, tap to retry
          </Text>
        </Pressable>
      )}
    </View>
  )
}
