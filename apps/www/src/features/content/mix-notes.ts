import { UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { QueueTrack } from '@gbfm/player'
import { activeTracklistIndex } from '@gbfm/rich-content/tracklist'
import { Schema } from 'effect'

import { musicEntityLabels } from '../../domain/content/music-platform'
import { glyph } from '../../ui/icons'
import { musicPlatformIcon } from '../../ui/music-platform-icon'
import { blockView } from '../../ui/rich-content/render'
import { PlayerMessage, PlayerProvider } from '../player/provider'
import { MixNoteItem, MixNoteSection } from './mix-notes-document'
import { TracklistPlayer } from './tracklist-player'

const MixNotesMessage = UiSchema.TaggedEnum({
  ClickedTimestamp: { seconds: Schema.Number },
})

export const MixNotes = Html.component({
  name: 'MixNotes',
  props: Schema.Struct({ track: QueueTrack, sections: Schema.Array(MixNoteSection) }),
  model: Schema.Null,
  message: MixNotesMessage,
  reads: { provider: { owner: PlayerProvider, optional: true } },
}).make({
  init: () => null,
  update: ($, message) => {
    if (!$.reads.provider?.snapshot.transport.isInitialized) return $.model

    return $.send(
      PlayerProvider,
      PlayerMessage.RequestedPlayTrackAt({ track: $.props.track, seconds: message.seconds }),
    )
  },
  view: (h) => {
    const { track, sections } = h.props
    const snapshot = h.reads.provider?.snapshot
    const ready = snapshot?.transport.isInitialized === true
    const current = snapshot?.queue.current?.id === track.id

    const notes = sections.flatMap((section) =>
      MixNoteSection.match(section, { Prose: () => [], Notes: ({ notes }) => notes }),
    )

    const activeIndex = current
      ? activeTracklistIndex(
          notes.map(({ seconds }) => ({ timestamp: seconds })),
          snapshot.transport.currentTime,
        )
      : null

    const active = activeIndex === null ? undefined : notes[activeIndex]

    const itemView = (item: typeof MixNoteItem.Type) =>
      MixNoteItem.match(item, {
        Block: ({ block }) =>
          blockView(h, block, {
            tracklist: ({ tracks }) => TracklistPlayer(h, { props: { track, tracks } }),
          }),
        Reference: ({ entityType, url }) =>
          h.p.class('mix-note-reference not-prose').children(
            h.a
              .class('btn btn-sm')
              .attr('href', url)
              .attr('target', '_blank')
              .attr('rel', 'noopener noreferrer')
              .children(
                musicPlatformIcon(h, 'spotify', 'rich-content-music-link-icon'),
                `${musicEntityLabels[entityType]} on Spotify`,
                h.span.class('sr-only').children(' (opens in a new tab)'),
                glyph(h, 'externalLink', 'size-3'),
              ),
          ),
      })

    return h.div.class('rich-content mix-notes-body').children(
      sections.map((section) =>
        MixNoteSection.match(section, {
          Prose: ({ items }) => h.div.class('mix-notes-prose').children(items.map(itemView)),
          Notes: ({ notes }) =>
            h.ol
              .class('mix-notes')
              .attr('role', 'list')
              .attr('aria-label', 'Listening notes')
              .children(
                notes.map((note) =>
                  h.li
                    .class('mix-note')
                    .attr('data-active', note === active ? '' : undefined)
                    .children(
                      h.button
                        .attr('type', 'button')
                        .attr('aria-label', `Play the mix from ${note.label}`)
                        .attrs(note === active ? { 'aria-current': 'true' } : {})
                        .class('mix-note-time')
                        .disabled(!ready)
                        .on('click', MixNotesMessage.ClickedTimestamp({ seconds: note.seconds }))
                        .children(h.span.children(note.label)),
                      h.div.class('mix-note-body').children(note.items.map(itemView)),
                    ),
                ),
              ),
        }),
      ),
    )
  },
})
