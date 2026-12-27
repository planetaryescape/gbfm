import type { CompiledAudioResponse } from '@gbfm/api/audio'
import type { QueueTrackType } from '@gbfm/player'
import {
  activeTracklistIndex,
  formatTracklistTimestamp,
  tracklistDisplayParts,
} from '@gbfm/rich-content/tracklist'
import { Data, Effect, Exit, Predicate, Redacted } from 'effect'
import { useEffect, useState } from 'react'
import { Pressable, Text, View, type ViewStyle } from 'react-native'

import { readAudioDetail } from '@/api/audioReader'
import { DraftLabel } from '@/components/DraftLabel'
import { useAuthIdentity, useAuthStore } from '@/store/auth'
import { useThemeColors, withAlpha } from '@/theme/colors'
import { fonts } from '@/theme/fonts'
import { keyedContent } from '@/tweets/tweetContent'

import { canSeekTrackTimestamp } from './tracklistSeek'

type Audio = typeof CompiledAudioResponse.Type

type DetailResult = Data.TaggedEnum<{
  Ready: { readonly audio: Audio }
  Missing: { readonly reason: 'not-found' }
  Unavailable: { readonly reason: 'unavailable' }
}>

const DetailResult = Data.taggedEnum<DetailResult>()

export function MixTracklist({
  track,
  currentTime,
  duration,
  onSeek,
}: {
  readonly track: QueueTrackType
  readonly currentTime: number
  readonly duration: number
  readonly onSeek: (seconds: number) => Promise<void>
}) {
  const identity = useAuthIdentity()
  const token = useAuthStore((session) => session.sessionToken)
  const colors = useThemeColors()

  const [loaded, setLoaded] = useState<{
    readonly id: string
    readonly identity: string | null
    readonly token: string | null
    readonly attempt: number
    readonly result: DetailResult
  } | null>(null)

  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    let current = true

    if (track.type !== 'mix') return undefined

    const request = readAudioDetail(
      track.type,
      track.slug,
      token ? Redacted.make(token) : null,
    ).pipe(
      Effect.match({
        onSuccess: (audio): DetailResult => DetailResult.Ready({ audio }),
        onFailure: (error): DetailResult =>
          Predicate.isTagged(error, 'NotFound')
            ? DetailResult.Missing({ reason: 'not-found' })
            : DetailResult.Unavailable({ reason: 'unavailable' }),
      }),
    )

    void Effect.runPromiseExit(request).then((result) => {
      if (current) {
        setLoaded({
          id: track.id,
          identity,
          token,
          attempt,
          result: Exit.isSuccess(result)
            ? result.value
            : DetailResult.Unavailable({ reason: 'unavailable' }),
        })
      }
    })

    return () => {
      current = false
    }
  }, [attempt, identity, token, track.id, track.slug, track.type])

  const matching =
    loaded?.id === track.id &&
    loaded.identity === identity &&
    loaded.token === token &&
    loaded.attempt === attempt

  const detail = matching ? loaded.result : null
  const audio = detail && Predicate.isTagged(detail, 'Ready') ? detail.audio : null

  const tracks = audio?.richContent?.blocks.flatMap((block) =>
    Predicate.isTagged(block, 'Tracklist') ? block.tracks : [],
  )

  const active = tracks ? activeTracklistIndex(tracks, currentTime) : null

  if (detail && Predicate.isTagged(detail, 'Missing')) {
    return (
      <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 12 }}>
        Mix unavailable.
      </Text>
    )
  }

  if (detail && Predicate.isTagged(detail, 'Unavailable')) {
    return (
      <Pressable
        accessibilityRole='button'
        accessibilityLabel="Couldn't load tracklist. Retry"
        onPress={() => setAttempt((value) => value + 1)}
        style={{ minHeight: 44, justifyContent: 'center' }}>
        <Text style={{ color: colors.muted, fontFamily: fonts.mono, fontSize: 12 }}>
          Couldn't load tracklist. Tap to retry.
        </Text>
      </Pressable>
    )
  }

  if (!audio || (!audio.draft && !tracks?.length)) return null

  return (
    <View style={{ gap: 12 }}>
      {audio.draft ? <DraftLabel /> : null}
      {tracks?.length ? (
        <>
          <Text style={{ color: colors.strong, fontFamily: fonts.monoSemiBold, fontSize: 14 }}>
            Tracklist
          </Text>
          {keyedContent(tracks).map(({ item: entry, key }, index) => {
            const parts = tracklistDisplayParts(entry)
            const timestamp = entry.timestamp

            const canSeek = canSeekTrackTimestamp(timestamp, duration)

            const label = [parts.artist, parts.title].filter(Boolean).join(' - ')

            const content = (
              <>
                <Text
                  style={{
                    width: 54,
                    color: colors.muted,
                    fontFamily: fonts.mono,
                    fontSize: 11,
                  }}>
                  {timestamp !== undefined ? formatTracklistTimestamp(timestamp) : ''}
                </Text>
                <Text
                  style={{
                    flex: 1,
                    color: active === index ? colors.accent : colors.text,
                    fontFamily: fonts.mono,
                    fontSize: 13,
                  }}>
                  {label}
                </Text>
              </>
            )

            const style: ViewStyle = {
              minHeight: 44,
              flexDirection: 'row',
              alignItems: 'center',
              borderBottomWidth: 1,
              borderColor: withAlpha(colors.muted, 0.2),
            }

            return canSeek && timestamp !== undefined ? (
              <Pressable
                key={key}
                accessibilityRole='button'
                accessibilityLabel={`Seek to ${formatTracklistTimestamp(timestamp)}, ${label}`}
                onPress={() => {
                  void onSeek(timestamp).catch(() => {
                    Effect.runFork(Effect.logError('Unable to seek audio'))
                  })
                }}
                style={style}>
                {content}
              </Pressable>
            ) : (
              <View key={key} accessible accessibilityLabel={label} style={style}>
                {content}
              </View>
            )
          })}
        </>
      ) : null}
    </View>
  )
}
