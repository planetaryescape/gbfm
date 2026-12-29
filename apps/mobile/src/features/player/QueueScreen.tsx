import { useRouter } from 'expo-router'
import { useCallback, useMemo } from 'react'
import { Pressable, View } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { upNextStart } from '@/audio/upNext'
import { AppText } from '@/components/AppText'
import { EmptyState } from '@/components/MessageState'
import { useThemeColors } from '@/theme/colors'
import { controlHeight, spacing } from '@/theme/shape'

import { QueueList } from './QueueList'

export function QueueScreen() {
  const { queue, skipTo, removeFromQueue, reorderQueue, clearUpNext } = useNowPlaying()
  const colors = useThemeColors()
  const router = useRouter()
  const start = upNextStart(queue)
  const tracks = useMemo(() => queue.tracks.slice(start), [queue.tracks, start])

  const play = useCallback(
    (index: number) => {
      skipTo(start + index)
      router.back()
    },
    [router, skipTo, start],
  )

  const remove = useCallback(
    (index: number) => removeFromQueue(start + index),
    [removeFromQueue, start],
  )

  const move = useCallback(
    (from: number, to: number) => reorderQueue(start + from, start + to),
    [reorderQueue, start],
  )

  return (
    <View style={{ flex: 1, paddingTop: spacing.section, backgroundColor: colors.background }}>
      <View
        style={{
          minHeight: controlHeight,
          flexDirection: 'row',
          alignItems: 'center',
          gap: 12,
          paddingHorizontal: spacing.page,
        }}>
        <AppText variant='section' style={{ flex: 1 }}>
          Up next
        </AppText>
        {tracks.length > 0 ? (
          <Pressable
            accessibilityRole='button'
            accessibilityLabel='Clear up next'
            onPress={clearUpNext}
            style={({ pressed }) => ({
              minWidth: controlHeight,
              minHeight: controlHeight,
              alignItems: 'flex-end',
              justifyContent: 'center',
              opacity: pressed ? 0.6 : 1,
            })}>
            <AppText variant='label' tone='tint'>
              Clear
            </AppText>
          </Pressable>
        ) : null}
      </View>
      {tracks.length > 0 ? (
        <QueueList tracks={tracks} onPlay={play} onRemove={remove} onMove={move} />
      ) : (
        <View style={{ paddingHorizontal: spacing.page }}>
          <EmptyState title='Nothing up next' detail='Mixes you add to the queue wait here.' />
        </View>
      )}
    </View>
  )
}
