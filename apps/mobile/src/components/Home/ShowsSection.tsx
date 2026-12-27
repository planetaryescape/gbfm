import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { Pressable, ScrollView, Text, View } from 'react-native'

import type { Show } from '@/api/shows'
import { SHOW_CARD_HEIGHT, SHOW_CARD_WIDTH, ShowCard } from '@/components/Home/ShowCard'
import type { showsAtom } from '@/store/atoms/shows'
import { useThemeColors, withAlpha } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

function ShowCardSkeleton() {
  const colors = useThemeColors()
  const placeholder = withAlpha(colors.accent, 0.22)
  const placeholderSoft = withAlpha(colors.accent, 0.1)

  return (
    <View style={{ width: SHOW_CARD_WIDTH, gap: 8 }}>
      <View
        style={{
          width: SHOW_CARD_WIDTH,
          height: 150,
          borderRadius: 4,
          borderWidth: 1,
          borderColor: withAlpha(colors.muted, 0.35),
          backgroundColor: placeholderSoft,
        }}
      />
      <View style={{ gap: 6, height: 36, justifyContent: 'center' }}>
        <View style={{ height: 10, width: '70%', borderRadius: 2, backgroundColor: placeholder }} />
        <View style={{ height: 8, width: '45%', borderRadius: 2, backgroundColor: placeholder }} />
      </View>
    </View>
  )
}

export function ShowsSection({ atom }: { readonly atom: typeof showsAtom }) {
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  const colors = useThemeColors()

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
        Radio shows
      </Text>
      {AsyncResult.isSuccess(result) && result.value.length > 0 ? (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -20 }}
          contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
          {result.value.map((show: Show) => (
            <ShowCard key={show.id} show={show} />
          ))}
        </ScrollView>
      ) : AsyncResult.isSuccess(result) ? (
        <View
          style={{
            height: SHOW_CARD_HEIGHT,
            borderWidth: 2,
            borderColor: colors.muted,
            borderRadius: 4,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Text style={{ color: colors.text, fontFamily: fonts.mono, fontSize: 13 }}>
            no shows yet
          </Text>
        </View>
      ) : AsyncResult.isInitial(result) || AsyncResult.isWaiting(result) ? (
        <ScrollView
          horizontal
          scrollEnabled={false}
          showsHorizontalScrollIndicator={false}
          style={{ marginHorizontal: -20 }}
          contentContainerStyle={{ paddingHorizontal: 20, gap: 12 }}>
          {['a', 'b', 'c'].map((key) => (
            <ShowCardSkeleton key={key} />
          ))}
        </ScrollView>
      ) : (
        <Pressable
          accessibilityRole='button'
          onPress={refresh}
          style={({ pressed }) => ({
            height: SHOW_CARD_HEIGHT,
            borderWidth: 2,
            borderColor: colors.muted,
            borderRadius: 4,
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed ? 0.7 : 1,
          })}>
          <Text style={{ color: colors.text, fontFamily: fonts.mono, fontSize: 13 }}>
            couldn't load shows, tap to retry
          </Text>
        </Pressable>
      )}
    </View>
  )
}
