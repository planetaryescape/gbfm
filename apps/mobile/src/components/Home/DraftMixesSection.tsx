import { useAtomRefresh, useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { useRouter } from 'expo-router'
import { Pressable, Text, View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { DraftLabel } from '@/components/DraftLabel'
import type { useDraftMixesAtom } from '@/store/atoms/featured-mix'
import { useThemeColors } from '@/theme/colors'
import { fonts } from '@/theme/fonts'

export function DraftMixesSection({
  atom,
}: {
  readonly atom: ReturnType<typeof useDraftMixesAtom>
}) {
  const result = useAtomValue(atom)
  const refresh = useAtomRefresh(atom)
  const { loadAndPlay } = useNowPlaying()
  const router = useRouter()
  const colors = useThemeColors()

  if (AsyncResult.isFailure(result)) {
    return (
      <Pressable
        accessibilityRole='button'
        onPress={refresh}
        style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 12 }}>
          Couldn't load drafts. Tap to retry.
        </Text>
      </Pressable>
    )
  }

  if (!AsyncResult.isSuccess(result) || result.value.length === 0) return null

  return (
    <View style={{ gap: 8 }}>
      <Text style={{ color: colors.muted, fontFamily: fonts.monoSemiBold, fontSize: 12 }}>
        Draft mixes
      </Text>
      {result.value.map((mix) => (
        <Pressable
          key={mix.id}
          accessibilityRole='button'
          accessibilityLabel={`Play draft mix ${mix.title}`}
          onPress={() => {
            loadAndPlay(mix)
            router.push('/now-playing')
          }}
          style={({ pressed }) => ({
            minHeight: 44,
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            opacity: pressed ? 0.7 : 1,
          })}>
          <Text style={{ color: colors.text, fontFamily: fonts.mono, fontSize: 13, flex: 1 }}>
            {mix.title}
          </Text>
          <DraftLabel />
        </Pressable>
      ))}
    </View>
  )
}
