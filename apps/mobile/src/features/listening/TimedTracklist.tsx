import type { AudioResponse } from '@gbfm/api/audio'
import {
  formatTracklistTimestamp,
  tracklistDisplayParts,
  type TracklistEntryValue,
} from '@gbfm/rich-content/tracklist'
import { memo, useMemo } from 'react'
import { Pressable, View, type ViewStyle } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AppText } from '@/components/AppText'
import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'
import { keyedContent } from '@/tweets/tweetContent'

import { timedTracks, trackRowHeight, type TimedTrack } from './timedTracks'
import { useStartAt } from './useStartAt'

const STACKED_ROW = 52

function TrackName({
  entry,
  stacked,
}: {
  readonly entry: TracklistEntryValue
  readonly stacked: boolean
}) {
  const { title, artist } = tracklistDisplayParts(entry)

  if (!stacked)
    return (
      <AppText variant='label' numberOfLines={1} style={{ flex: 1 }}>
        {title}
        {artist ? <AppText variant='supporting'>{` ${artist}`}</AppText> : null}
      </AppText>
    )

  return (
    <View style={{ flex: 1 }}>
      <AppText variant='label' numberOfLines={2}>
        {title}
      </AppText>
      {artist ? (
        <AppText variant='supporting' numberOfLines={1}>
          {artist}
        </AppText>
      ) : null}
    </View>
  )
}

function TrackRow({
  track,
  onStart,
}: {
  readonly track: TimedTrack
  readonly onStart: (seconds: number) => void
}) {
  const colors = useThemeColors()
  const { entry, startsAt, seconds } = track
  const height = trackRowHeight(seconds)
  const { title, artist } = tracklistDisplayParts(entry)
  const label = [title, artist].filter(Boolean).join(', ')

  const style: ViewStyle = {
    minHeight: height,
    flexDirection: 'row',
    alignItems: 'flex-start',
    gap: 12,
    paddingVertical: 8,
    paddingHorizontal: spacing.page,
    borderTopWidth: 1,
    borderTopColor: colors.line,
  }

  const content = (
    <>
      <TrackName entry={entry} stacked={height >= STACKED_ROW} />
      {entry.timestamp === undefined ? null : (
        <AppText variant='timestamp'>{formatTracklistTimestamp(entry.timestamp)}</AppText>
      )}
    </>
  )

  return startsAt === null ? (
    <View accessible accessibilityLabel={label} style={style}>
      {content}
    </View>
  ) : (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={`${label}, ${formatTracklistTimestamp(startsAt)}`}
      accessibilityHint='Starts the mix here'
      onPress={() => onStart(startsAt)}
      style={({ pressed }) => [style, { opacity: pressed ? 0.6 : 1 }]}>
      {content}
    </Pressable>
  )
}

const TrackRows = memo(function TrackRows({
  entries,
  duration,
  onStart,
}: {
  readonly entries: ReadonlyArray<TracklistEntryValue>
  readonly duration: number
  readonly onStart: (seconds: number) => void
}) {
  const tracks = useMemo(() => keyedContent(timedTracks(entries, duration)), [duration, entries])

  return tracks.map(({ item, key }) => <TrackRow key={key} track={item} onStart={onStart} />)
})

export function TimedTracklist({
  mix,
  entries,
}: {
  readonly mix: typeof AudioResponse.Type
  readonly entries: ReadonlyArray<TracklistEntryValue>
}) {
  const { track, duration } = useNowPlaying()
  const startAt = useStartAt(mix)

  return (
    <TrackRows entries={entries} duration={track?.id === mix.id ? duration : 0} onStart={startAt} />
  )
}
