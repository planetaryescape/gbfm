import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import {
  formatScrubberDelta,
  formatScrubberTime,
  QueueTracklistEntry,
  scrubberCurve,
  scrubberProgress,
  type QueueTracklistEntryType,
} from '@gbfm/player'
import { activeTracklistIndex, tracklistDisplayParts } from '@gbfm/rich-content/tracklist'
import { Predicate, Schema } from 'effect'

import { PlayerControlMessage, PlayerProviderMessage, SeekPreview } from './domain'
import { ScrubberHoverMessage, TrackScrubberGesture, TrackScrubberHover } from './gestures'
import { time } from './presentation'
import { PlayerProvider } from './provider'

interface ScrubberChapter {
  readonly index: number
  readonly timestamp: number
  readonly ratio: number
  readonly endRatio: number
  readonly title: string
  readonly artist?: string
}

const scrubberChapters = (
  tracklist: ReadonlyArray<QueueTracklistEntryType> | undefined,
  duration: number,
): ReadonlyArray<ScrubberChapter> => {
  if (!tracklist?.length || !Number.isFinite(duration) || duration <= 0) return []

  const raw = tracklist
    .map((entry, index) => ({ entry, index }))
    .filter(
      (
        item,
      ): item is {
        readonly entry: QueueTracklistEntryType & { readonly timestamp: number }
        readonly index: number
      } =>
        item.entry.timestamp !== undefined &&
        Number.isFinite(item.entry.timestamp) &&
        item.entry.timestamp >= 0 &&
        item.entry.timestamp < duration,
    )
    .sort((a, b) => a.entry.timestamp - b.entry.timestamp)

  return raw.map((item, position): ScrubberChapter => {
    const next = raw[position + 1]
    const parts = tracklistDisplayParts(item.entry)

    const base = {
      index: item.index,
      timestamp: item.entry.timestamp,
      ratio: item.entry.timestamp / duration,
      endRatio: next ? next.entry.timestamp / duration : 1,
      title: parts.title,
    }

    return parts.artist ? { ...base, artist: parts.artist } : base
  })
}

const chapterAtTime = (
  tracklist: ReadonlyArray<QueueTracklistEntryType> | undefined,
  seconds: number,
) => {
  if (!tracklist?.length) return null
  const index = activeTracklistIndex(tracklist, seconds)

  if (index === null) return null
  const entry = tracklist[index]

  if (!entry) return null

  return { index, ...tracklistDisplayParts(entry) }
}

const DesktopSeekMessage = UiSchema.TaggedEnum({
  RequestedDesktopSeek: { seconds: Schema.Number },
})

const DesktopScrubberMessage = Schema.Union([ScrubberHoverMessage, DesktopSeekMessage])

const DesktopScrubberModel = Schema.Struct({
  hover: Schema.NullOr(Schema.Struct({ ratio: Schema.Number, seconds: Schema.Number })),
})

const DesktopScrubber = Html.component({
  name: 'DesktopScrubber',
  props: Schema.Struct({
    currentTime: Schema.Number,
    duration: Schema.Number,
    tracklist: Schema.optional(Schema.Array(QueueTracklistEntry)),
  }),
  model: DesktopScrubberModel,
  message: DesktopScrubberMessage,
  restore: false,
}).make({
  init: () => ({ hover: null }),
  update: ($, message) => {
    if (Predicate.isTagged(message, 'RequestedDesktopSeek'))
      return $.send(
        PlayerProvider,
        PlayerProviderMessage.RequestedSeek({ seconds: message.seconds }),
      )

    return ScrubberHoverMessage.match(message, {
      HoveredScrubber: ({ ratio, seconds }) => $.evolve({ hover: { ratio, seconds } }),
      ClearedScrubberHover: () => $.evolve({ hover: null }),
    })
  },
  view: (h, model) => {
    const { currentTime, duration, tracklist } = h.props
    const enabled = Number.isFinite(duration) && duration > 0
    const position = scrubberProgress(currentTime, duration)
    const chapters = scrubberChapters(tracklist, duration)
    const hover = enabled ? model.hover : null
    const hoverChapter = hover ? chapterAtTime(tracklist, hover.seconds) : null

    const hoveredSegment =
      hover && hoverChapter
        ? chapters.find((chapter) => chapter.index === hoverChapter.index)
        : undefined

    const activeSegment =
      chapters.length > 0
        ? chapters.find(
            (chapter) => chapter.index === activeTracklistIndex(tracklist ?? [], currentTime),
          )
        : undefined

    const currentChapter = chapterAtTime(tracklist, currentTime)

    const valueText = currentChapter
      ? `${formatScrubberTime(currentTime, duration)} of ${formatScrubberTime(duration, duration)} - ${currentChapter.title}${currentChapter.artist ? ` by ${currentChapter.artist}` : ''}`
      : `${formatScrubberTime(currentTime, duration)} of ${formatScrubberTime(duration, duration)}`

    const container = h.div
      .class('player-scrubber-desktop hidden sm:block')
      .attr('data-disabled', String(!enabled))
      .attr('data-has-chapters', chapters.length > 0 ? 'true' : undefined)

    const mounted = enabled ? container.onMount(TrackScrubberHover({ duration })) : container

    return mounted.children(
      hover &&
        h.div
          .class('player-scrubber-tooltip')
          .attr('aria-hidden', 'true')
          .style({ '--hover-x': `${hover.ratio * 100}%` })
          .children(
            h.div
              .class('player-scrubber-tooltip-head')
              .children(
                hoverChapter &&
                  h.span
                    .class('player-scrubber-tooltip-index')
                    .children(String(hoverChapter.index + 1).padStart(2, '0')),
                h.span
                  .class('player-scrubber-tooltip-time')
                  .children(formatScrubberTime(hover.seconds, duration)),
              ),
            hoverChapter &&
              h.span.class('player-scrubber-tooltip-title').children(hoverChapter.title),
            hoverChapter?.artist &&
              h.span.class('player-scrubber-tooltip-artist').children(hoverChapter.artist),
          ),
      h.div
        .class('player-scrubber-rail')
        .attr('aria-hidden', 'true')
        .children(
          h.div.class('player-scrubber-track').children(
            activeSegment &&
              !hoveredSegment &&
              h.div.class('player-scrubber-chapter-active').style({
                left: `${activeSegment.ratio * 100}%`,
                width: `${Math.max(0, activeSegment.endRatio - activeSegment.ratio) * 100}%`,
              }),
            hoveredSegment &&
              h.div.class('player-scrubber-chapter-hover').style({
                left: `${hoveredSegment.ratio * 100}%`,
                width: `${Math.max(0, hoveredSegment.endRatio - hoveredSegment.ratio) * 100}%`,
              }),
            h.div.class('player-scrubber-played').style({ width: `${position * 100}%` }),
            hover && h.div.class('player-scrubber-cursor').style({ left: `${hover.ratio * 100}%` }),
            chapters.map((chapter) =>
              chapter.ratio > 0.002
                ? h.span
                    .key(String(chapter.index))
                    .class('player-scrubber-chapter-mark')
                    .style({ left: `${chapter.ratio * 100}%` })
                : null,
            ),
          ),
          h.div.class('player-scrubber-thumb').style({ left: `${position * 100}%` }),
        ),
      h.input
        .attr('type', 'range')
        .attr('min', '0')
        .attr('max', String(enabled ? duration : 0))
        .attr('step', '0.1')
        .value(String(currentTime))
        .disabled(!enabled)
        .on('input', ({ value }) =>
          DesktopSeekMessage.RequestedDesktopSeek({ seconds: Number(value) }),
        )
        .attr('aria-label', 'Playback position')
        .attr('aria-valuetext', valueText)
        .class('player-scrubber-native'),
    )
  },
})

const ScrubberProps = Schema.Struct({
  currentTime: Schema.Number,
  duration: Schema.Number,
  trackId: Schema.String,
  preview: Schema.NullOr(SeekPreview),
  isOpen: Schema.Boolean,
  tracklist: Schema.optional(Schema.Array(QueueTracklistEntry)),
})

const ScrubberControl = Html.component({
  name: 'ScrubberControl',
  props: ScrubberProps,
  model: Schema.Null,
  message: PlayerControlMessage,
  restore: false,
}).make({
  init: () => null,
  update: ($, message) => $.send(PlayerProvider, message),
  view: (h) => {
    const { currentTime, duration, trackId, preview, isOpen, tracklist } = h.props
    const enabled = Number.isFinite(duration) && duration > 0
    const position = scrubberProgress(currentTime, duration)
    const curve = scrubberCurve(position)
    const chapters = scrubberChapters(tracklist, duration)
    const previewChapter = preview ? chapterAtTime(tracklist, preview.seconds) : null

    const path = (d: string, className: string) =>
      h
        .el('path')
        .attr('d', d)
        .attr('fill', 'none')
        .attr('stroke-linecap', 'square')
        .attr('class', className)

    const hill = h.div
      .key(`${trackId}:${String(isOpen)}`)
      .class('hill-scrubber sm:hidden')
      .attr('data-disabled', String(!enabled))
      .style({ '--scrub-x': `${(preview?.pointerRatio ?? curve.x / 320) * 100}%` })

    const mounted = isOpen ? hill.onMount(TrackScrubberGesture({ trackId })) : hill

    return h.div.class('mb-4 shrink-0 sm:mb-8').children(
      mounted.children(
        preview &&
          h.div
            .class('hill-scrubber-preview')
            .attr('aria-hidden', 'true')
            .children(
              previewChapter &&
                h.span.class('hill-scrubber-preview-track').children(previewChapter.title),
              previewChapter?.artist &&
                h.span.class('hill-scrubber-preview-artist').children(previewChapter.artist),
              h.span
                .class('hill-scrubber-preview-time')
                .children(formatScrubberTime(preview.seconds, duration)),
              h.span
                .class('hill-scrubber-preview-delta')
                .children(formatScrubberDelta(preview.seconds, preview.referenceSeconds, duration)),
              h.span
                .class('hill-scrubber-preview-mode')
                .children(preview.fine ? 'Fine seeking' : 'Hold to fine-seek'),
            ),
        h
          .el('svg')
          .attr('class', 'hill-scrubber-art')
          .attr('viewBox', '0 0 320 64')
          .attr('preserveAspectRatio', 'none')
          .attr('aria-hidden', 'true')
          .children(
            path(curve.track, 'hill-scrubber-track'),
            path(curve.played, 'hill-scrubber-played'),
            ...chapters.flatMap((chapter) => {
              if (chapter.ratio <= 0.002) return []
              const cx = 56 + chapter.ratio * 208

              return [
                h
                  .el('line')
                  .key(`ch-${chapter.index}`)
                  .attr('x1', String(cx))
                  .attr('x2', String(cx))
                  .attr('y1', '38')
                  .attr('y2', '50')
                  .attr('class', 'hill-scrubber-chapter'),
              ]
            }),
            h
              .el('rect')
              .attr('x', String(curve.x - 6))
              .attr('y', '38')
              .attr('width', '12')
              .attr('height', '12')
              .attr('class', 'hill-scrubber-thumb'),
          ),
        h.input
          .attr('type', 'range')
          .attr('min', '0')
          .attr('max', String(enabled ? duration : 0))
          .attr('step', '0.1')
          .value(String(position * (enabled ? duration : 0)))
          .disabled(!enabled)
          .on('input', ({ value }) =>
            PlayerProviderMessage.RequestedSeek({ seconds: Number(value) }),
          )
          .attr('aria-label', 'Playback position')
          .attr(
            'aria-valuetext',
            `${formatScrubberTime(currentTime, duration)} of ${formatScrubberTime(duration, duration)}`,
          )
          .class('hill-scrubber-input'),
      ),
      DesktopScrubber(h, {
        props: tracklist ? { currentTime, duration, tracklist } : { currentTime, duration },
      }),
      h.div
        .class('mt-2 flex justify-between text-xs tabular-nums text-muted-foreground')
        .children(h.span(time(currentTime)), h.span(`-${time(duration - currentTime)}`)),
    )
  },
})

export const Scrubber = <Message>(h: Html.H<Message>, options: typeof ScrubberProps.Type) =>
  ScrubberControl(h, { props: options })
