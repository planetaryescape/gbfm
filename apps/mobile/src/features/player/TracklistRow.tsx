import {
  formatTracklistTimestamp,
  tracklistDisplayParts,
  type TracklistEntryValue,
} from '@gbfm/rich-content/tracklist'
import type { ComponentRef, Ref } from 'react'
import { Pressable, View, type ViewStyle } from 'react-native'

import { AppText } from '@/components/AppText'

const style: ViewStyle = {
  minHeight: 44,
  flexDirection: 'row',
  alignItems: 'center',
  gap: 12,
  paddingVertical: 6,
}

export function TracklistRow({
  entry,
  isCurrent,
  showsArtist,
  onJump,
  ref,
}: {
  readonly entry: TracklistEntryValue
  readonly isCurrent: boolean
  readonly showsArtist: boolean
  readonly onJump: ((seconds: number) => void) | null
  readonly ref?: Ref<ComponentRef<typeof View>> | undefined
}) {
  const { title, artist } = tracklistDisplayParts(entry)
  const { timestamp } = entry
  const time = timestamp === undefined ? null : formatTracklistTimestamp(timestamp)
  const name = [title, artist].filter(Boolean).join(', ')

  const content = (
    <>
      <View style={{ flex: 1, gap: 2 }}>
        <AppText
          accessibilityRole='text'
          variant={isCurrent ? 'title' : 'headline'}
          tone={isCurrent || showsArtist ? 'ink' : 'dim'}
          numberOfLines={isCurrent ? 3 : 1}>
          {title}
        </AppText>
        {artist && (isCurrent || showsArtist) ? (
          <AppText variant='supporting' tone={isCurrent ? 'ink' : 'dim'} numberOfLines={2}>
            {artist}
          </AppText>
        ) : null}
      </View>
      {time ? (
        <AppText variant='timestamp' tone={isCurrent ? 'ink' : 'dim'} maxFontSizeMultiplier={2}>
          {time}
        </AppText>
      ) : null}
    </>
  )

  return onJump && timestamp !== undefined ? (
    <Pressable
      ref={ref}
      accessibilityRole='button'
      accessibilityLabel={`${name}, ${time}`}
      accessibilityHint='Jumps to this track'
      accessibilityState={{ selected: isCurrent }}
      onPress={() => onJump(timestamp)}
      style={({ pressed }) => [style, { opacity: pressed ? 0.6 : 1 }]}>
      {content}
    </Pressable>
  ) : (
    <View
      ref={ref}
      accessible
      accessibilityLabel={name}
      accessibilityState={{ selected: isCurrent }}
      style={style}>
      {content}
    </View>
  )
}
