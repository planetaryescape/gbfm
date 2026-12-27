import type { TracklistEntryValue } from '@gbfm/rich-content/tracklist'
import { type ComponentRef, memo, useLayoutEffect, useMemo, useRef } from 'react'
import { ScrollView, View } from 'react-native'

import { LoadingRows } from '@/components/LoadingRows'
import { EmptyState, ErrorState } from '@/components/MessageState'

import { MixTracks } from './mixTracks'
import { TracklistRow } from './TracklistRow'
import { tracklistRows } from './tracklistRows'
import { canSeekTrackTimestamp } from './tracklistSeek'
import { usePlayerReducedMotion } from './usePlayerReducedMotion'

type TracklistViewProps = {
  readonly mixTracks: MixTracks
  readonly currentIndex: number | null
  readonly duration: number
  readonly open: boolean
  readonly onJump: (seconds: number) => void
  readonly onRetry: () => void
}

function Tracks({
  tracks,
  currentIndex,
  duration,
  open,
  onJump,
}: Omit<TracklistViewProps, 'mixTracks' | 'onRetry'> & {
  readonly tracks: ReadonlyArray<TracklistEntryValue>
}) {
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null)
  const content = useRef<ComponentRef<typeof View>>(null)
  const anchor = useRef<ComponentRef<typeof View>>(null)
  const reduced = usePlayerReducedMotion()
  const isTimed = tracks.some((track) => track.timestamp !== undefined)
  const rows = useMemo(() => tracklistRows(tracks), [tracks])
  const anchorIndex = Math.max(0, (currentIndex ?? 0) - 1)
  const anchorKey = rows[anchorIndex]?.key

  useLayoutEffect(() => {
    if (!open || anchorKey === undefined || !content.current) return

    anchor.current?.measureLayout(content.current, (_x, y) =>
      scroll.current?.scrollTo({ y, animated: !reduced }),
    )
  }, [anchorKey, open, reduced])

  return (
    <ScrollView ref={scroll} contentContainerStyle={{ paddingBottom: 24 }}>
      <View ref={content} collapsable={false}>
        {rows.map(({ entry, key }, index) => (
          <TracklistRow
            key={key}
            ref={key === anchorKey ? anchor : undefined}
            entry={entry}
            isCurrent={index === currentIndex}
            showsArtist={!isTimed}
            onJump={canSeekTrackTimestamp(entry.timestamp, duration) ? onJump : null}
          />
        ))}
      </View>
    </ScrollView>
  )
}

export const TracklistView = memo(function TracklistView({
  mixTracks,
  onRetry,
  ...rest
}: TracklistViewProps) {
  return MixTracks.$match(mixTracks, {
    Loading: () => <LoadingRows />,
    Ready: ({ tracks }) => <Tracks tracks={tracks} {...rest} />,
    Missing: () => <EmptyState title='Mix unavailable' detail='It may have been taken down.' />,
    Unavailable: () => <ErrorState title='The tracklist did not load' onRetry={onRetry} />,
  })
})
