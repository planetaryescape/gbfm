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

const chapterCuts = (
  chapters: ReadonlyArray<ScrubberChapter>,
  project: (ratio: number) => number = (ratio) => ratio,
) => {
  const stops = chapters.flatMap(({ ratio }) => {
    if (ratio <= 0.002) return []
    const x = `${(project(ratio) * 100).toFixed(3)}%`

    return [`#000 calc(${x} - 1px), #0000 calc(${x} - 1px) calc(${x} + 1px), #000 calc(${x} + 1px)`]
  })

  return stops.length > 0 ? `linear-gradient(to right, ${stops.join(', ')})` : 'none'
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
  hovering: Schema.Boolean,
})

export const DesktopScrubber = Html.component({
  name: 'DesktopScrubber',
  props: Schema.Struct({
    currentTime: Schema.Number,
    duration: Schema.Number,
    tracklist: Schema.optional(Schema.Array(QueueTracklistEntry)),
  }),
  model: DesktopScrubberModel,
  message: DesktopScrubberMessage,
  reads: { provider: { owner: PlayerProvider, optional: true } },
  restore: false,
}).make({
  init: () => ({ hover: null, hovering: false }),
  update: ($, message) => {
    if (Predicate.isTagged(message, 'RequestedDesktopSeek'))
      return $.send(
        PlayerProvider,
        PlayerProviderMessage.RequestedSeek({ seconds: message.seconds }),
      )

    return ScrubberHoverMessage.match(message, {
      HoveredScrubber: ({ ratio, seconds }) =>
        $.evolve({ hover: { ratio, seconds }, hovering: true }),
      ClearedScrubberHover: () => $.evolve({ hovering: false }),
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

    const currentChapter = chapterAtTime(tracklist, currentTime)

    const valueText = currentChapter
      ? `${formatScrubberTime(currentTime, duration)} of ${formatScrubberTime(duration, duration)} - ${currentChapter.title}${currentChapter.artist ? ` by ${currentChapter.artist}` : ''}`
      : `${formatScrubberTime(currentTime, duration)} of ${formatScrubberTime(duration, duration)}`

    const hovering = model.hovering && hover ? '' : undefined

    const container = h.div
      .class('player-scrubber-desktop')
      .attr('data-disabled', String(!enabled))
      .attr('data-hovering', hovering)
      .style({
        '--position': String(position),
        '--hover': String(hover?.ratio ?? 0),
        '--chapter-cuts': chapterCuts(chapters),
      })

    const mounted = enabled ? container.onMount(TrackScrubberHover({ duration })) : container

    return mounted.children(
      hover &&
        h.div
          .class('player-scrubber-tooltip')
          .attr('aria-hidden', 'true')
          .attr('data-chapter', hoverChapter ? '' : undefined)
          .children(
            hoverChapter &&
              h.span.class('player-scrubber-tooltip-title').children(hoverChapter.title),
            h.span.class('player-scrubber-tooltip-time').children(time(hover.seconds)),
            hoverChapter?.artist &&
              h.span.class('player-scrubber-tooltip-artist').children(hoverChapter.artist),
          ),
      h.div
        .class('player-scrubber-rail')
        .attr('aria-hidden', 'true')
        .children(
          hoveredSegment &&
            h.div.class('player-scrubber-hovered').style({
              '--start': String(hoveredSegment.ratio),
              '--span': String(Math.max(0, hoveredSegment.endRatio - hoveredSegment.ratio)),
            }),
          h.div.class('player-scrubber-played'),
          hover && h.div.class('player-scrubber-cursor'),
        ),
      h.div.class('player-scrubber-needle').attr('aria-hidden', 'true').children(h.span()),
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
  wide: Schema.optional(Schema.NullOr(Schema.Boolean)),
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
    const { currentTime, duration, trackId, preview, isOpen, tracklist, wide } = h.props
    const enabled = Number.isFinite(duration) && duration > 0
    const position = scrubberProgress(wide === true ? 0 : currentTime, duration)
    const desktopTime = wide === false ? 0 : currentTime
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
      .style({
        '--scrub-x': `${(preview?.pointerRatio ?? curve.x / 320) * 100}%`,
        '--playhead-x': `${(curve.x / 320) * 100}%`,
        '--chapter-cuts': chapterCuts(chapters, (ratio) => (56 + ratio * 208) / 320),
      })

    const mounted = isOpen ? hill.onMount(TrackScrubberGesture({ trackId })) : hill

    return h.div.class('player-scrubber').children(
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
              h.span.class('hill-scrubber-preview-time').children(time(preview.seconds)),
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
          ),
        h.div.class('hill-scrubber-thumb').attr('aria-hidden', 'true'),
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
            `${formatScrubberTime(wide === true ? 0 : currentTime, duration)} of ${formatScrubberTime(duration, duration)}`,
          )
          .class('hill-scrubber-input'),
      ),
      DesktopScrubber(h, {
        props: tracklist
          ? { currentTime: desktopTime, duration, tracklist }
          : { currentTime: desktopTime, duration },
      }),
    )
  },
})

export const Scrubber = <Message>(h: Html.H<Message>, options: typeof ScrubberProps.Type) =>
  ScrubberControl(h, { props: options })
