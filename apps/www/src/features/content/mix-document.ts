import type { RichContentBlock, RichContentDocument } from '@gbfm/rich-content/schema'
import { Predicate } from 'effect'

const isTracklistHeading = (block: RichContentBlock | undefined) =>
  block !== undefined &&
  Predicate.isTagged(block, 'Heading') &&
  block.children
    .map((inline) => (Predicate.isTagged(inline, 'Text') ? inline.value : ''))
    .join('')
    .trim()
    .toLowerCase() === 'tracklist'

export const liftTracklist = (document: RichContentDocument): RichContentDocument | null => {
  const tracklists = document.blocks.filter((block) => Predicate.isTagged(block, 'Tracklist'))

  if (tracklists.length !== 1) return null

  return {
    ...document,
    blocks: document.blocks.filter(
      (block, index) =>
        !Predicate.isTagged(block, 'Tracklist') &&
        !(isTracklistHeading(block) && Predicate.isTagged(document.blocks[index + 1], 'Tracklist')),
    ),
  }
}
