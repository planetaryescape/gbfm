import type {
  RichContentBlock,
  RichContentDocument,
  RichContentInline,
} from '@gbfm/rich-content/schema'
import { Predicate } from 'effect'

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
