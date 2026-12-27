import type {
  RichContentBlock,
  RichContentDocument,
  RichContentInline,
} from '@gbfm/rich-content/schema'
import { Match, Predicate } from 'effect'

const plainText = (inlines: ReadonlyArray<RichContentInline>): string =>
  inlines
    .map((inline) => {
      if ('children' in inline) return plainText(inline.children)

      return 'value' in inline ? inline.value : ''
    })
    .join('')

const isTracklistHeading = (block: RichContentBlock) =>
  Predicate.isTagged(block, 'Heading') &&
  /^track\s?list[.:]?$/i.test(plainText(block.children).trim())

const isLead = (block: RichContentBlock) =>
  !Predicate.isTagged(block, 'Heading') && !Predicate.isTagged(block, 'ThematicBreak')

export const writeUpOf = (document: RichContentDocument | undefined) => {
  const blocks = (document?.blocks ?? []).filter(
    (block) => !Predicate.isTagged(block, 'Tracklist') && !isTracklistHeading(block),
  )

  const leadEnd = blocks.findIndex(isLead) + 1

  return { lead: blocks.slice(0, leadEnd), rest: leadEnd === 0 ? [] : blocks.slice(leadEnd) }
}

export type WriteUpPolicy = 'public' | 'private-preview'

const privateInlineText = (inlines: ReadonlyArray<RichContentInline>): string =>
  inlines
    .map((inline): string => {
      if ('children' in inline) return privateInlineText(inline.children)

      return Match.valueTags(inline, {
        Image: ({ alt }) => alt,
        Break: () => '\n',
        Text: ({ value }) => value,
        InlineCode: ({ value }) => value,
      })
    })
    .join('')

const privateBlockText = (blocks: ReadonlyArray<RichContentBlock>): string =>
  blocks
    .flatMap((block) => {
      const text = Match.valueTags(block, {
        Paragraph: ({ children }) => privateInlineText(children),
        Heading: ({ children }) => privateInlineText(children),
        Quote: ({ children }) => privateBlockText(children),
        CardGroup: ({ children }) => privateBlockText(children),
        List: ({ items }) => items.map(({ children }) => privateBlockText(children)).join('\n'),
        Code: ({ value }) => value,
        ThematicBreak: () => '',
        Table: ({ rows }) => rows.map((row) => row.map(privateInlineText).join(' | ')).join('\n'),
        MusicEmbed: ({ music, blurb, showTracks }) =>
          [
            [music.title, music.artists.join(', ')].filter((value) => value.length > 0).join(' · '),
            blurb ?? '',
            ...(showTracks ? music.tracks.map((track) => track.title) : []),
          ]
            .filter((value) => value.length > 0)
            .join('\n'),
        ExternalMediaEmbed: ({ title }) => title,
        Tracklist: ({ tracks }) =>
          tracks
            .map(({ title, artist }) => [artist, title].filter((value) => value).join(' · '))
            .join('\n'),
        UnavailableEmbed: ({ label }) => label,
        Unsupported: () => 'This content is unavailable in private preview.',
      })

      return text.length > 0 ? [text] : []
    })
    .join('\n\n')

/** Private previews produce text only, never a media-capable render tree or resource URLs. */
export const writeUpContent = (
  document: RichContentDocument | undefined,
  description: string | null,
  policy: WriteUpPolicy,
):
  | { readonly policy: 'private-preview'; readonly text: string }
  | {
      readonly policy: 'public'
      readonly lead: ReadonlyArray<RichContentBlock>
      readonly rest: ReadonlyArray<RichContentBlock>
      readonly description: string | null
    } =>
  policy === 'private-preview'
    ? { policy, text: privateBlockText(document?.blocks ?? []) || description || '' }
    : { policy, ...writeUpOf(document), description }
