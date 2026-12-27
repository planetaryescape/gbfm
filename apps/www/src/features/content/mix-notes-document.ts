import { mediaReference } from '@gbfm/rich-content/media'
import {
  Block,
  MusicEntityType,
  SafeUrl,
  type RichContentBlock,
  type RichContentInline,
} from '@gbfm/rich-content/schema'
import { parseTracklistEntry } from '@gbfm/rich-content/tracklist'
import { Data, Predicate, Schema } from 'effect'

export const MixNoteItem = Schema.TaggedUnion({
  Block: { block: Block },
  Reference: { entityType: MusicEntityType, url: SafeUrl },
})

export type MixNoteItem = typeof MixNoteItem.Type

const MixNote = Schema.Struct({
  seconds: Schema.Number,
  label: Schema.String,
  items: Schema.Array(MixNoteItem),
})

export type MixNote = typeof MixNote.Type

export const MixNoteSection = Schema.TaggedUnion({
  Prose: { items: Schema.Array(MixNoteItem) },
  Notes: { notes: Schema.Array(MixNote) },
})

export type MixNoteSection = typeof MixNoteSection.Type

const blockOf = Data.taggedEnum<RichContentBlock>()

const inlineOf = Data.taggedEnum<RichContentInline>()

type Paragraph = Extract<RichContentBlock, { readonly _tag: 'Paragraph' }>

const NOTE_PREFIX = /^\s*((?:\d{1,2}:)?\d{1,3}:[0-5]\d)[ \t]+[-–—][ \t]+/

const DIRECTIVE_OPENING = /(?:^|\n)[ \t]*::(track|album|playlist)\{url="$/

const DIRECTIVE_CLOSING = /(?:"|%22)(?:\}|%7D)$/i

const asBlock = (block: RichContentBlock) => MixNoteItem.cases.Block.make({ block })

const paragraphItem = (children: ReadonlyArray<RichContentInline>) => {
  const last = children.at(-1)

  const trimmed =
    last && Predicate.isTagged(last, 'Text')
      ? [...children.slice(0, -1), inlineOf.Text({ value: last.value.trimEnd() })]
      : children

  const visible = trimmed.some(
    (child) => !Predicate.isTagged(child, 'Text') || child.value.trim().length > 0,
  )

  return visible ? [asBlock(blockOf.Paragraph({ children: trimmed }))] : []
}

/**
 * A `::track` line indented four or more spaces parses as paragraph text with an autolinked URL.
 * Only that exact shape is turned back into a link; anything else stays as authored.
 */
const leakedDirective = (
  text: RichContentInline,
  link: RichContentInline | undefined,
  after: RichContentInline | undefined,
) => {
  if (!Predicate.isTagged(text, 'Text') || !link || !Predicate.isTagged(link, 'Link')) return null

  if (after && !(Predicate.isTagged(after, 'Text') && after.value.startsWith('\n'))) return null

  const opening = DIRECTIVE_OPENING.exec(text.value)
  const entityType = opening?.[1]

  if (!opening || !DIRECTIVE_CLOSING.test(link.href)) return null

  const url = link.href.replace(DIRECTIVE_CLOSING, '')
  const reference = URL.canParse(url) ? mediaReference(new URL(url)) : null

  if (reference?.provider !== 'spotify' || reference.musicType !== entityType) return null

  return {
    before: text.value.slice(0, opening.index),
    entityType: reference.musicType,
    url,
  }
}

const paragraphItems = (paragraph: Paragraph): ReadonlyArray<MixNoteItem> => {
  const items: Array<MixNoteItem> = []
  let pending: Array<RichContentInline> = []
  const children = [...paragraph.children]
  let recovered = false

  for (let index = 0; index < children.length; index++) {
    const child = children[index]

    if (!child) continue
    const leaked = leakedDirective(child, children[index + 1], children[index + 2])

    if (!leaked?.entityType) {
      pending.push(child)
      continue
    }

    recovered = true
    pending.push(inlineOf.Text({ value: leaked.before }))
    items.push(
      ...paragraphItem(pending),
      MixNoteItem.cases.Reference.make({ entityType: leaked.entityType, url: leaked.url }),
    )
    pending = []
    const after = children[index + 2]

    if (after && Predicate.isTagged(after, 'Text')) {
      children[index + 2] = inlineOf.Text({ value: after.value.replace(/^\n/, '') })
    }

    index += 1
  }

  if (!recovered) return [asBlock(paragraph)]
  items.push(...paragraphItem(pending))

  return items
}

const blockItems = (block: RichContentBlock) =>
  Predicate.isTagged(block, 'Paragraph') ? paragraphItems(block) : [asBlock(block)]

const leadingText = (paragraph: Paragraph) => {
  let text = ''

  for (const child of paragraph.children) {
    if (!Predicate.isTagged(child, 'Text')) break
    text += child.value
  }

  return text
}

const dropLeading = (children: ReadonlyArray<RichContentInline>, length: number) => {
  let remaining = length

  return children.flatMap((child): ReadonlyArray<RichContentInline> => {
    if (remaining === 0 || !Predicate.isTagged(child, 'Text')) return [child]
    const value = child.value.slice(remaining)
    remaining = Math.max(0, remaining - child.value.length)

    return value ? [inlineOf.Text({ value })] : []
  })
}

const noteStart = (block: RichContentBlock) => {
  if (!Predicate.isTagged(block, 'Paragraph')) return null
  const match = NOTE_PREFIX.exec(leadingText(block))
  const label = match?.[1]

  if (!match || !label) return null
  const seconds = parseTracklistEntry(`${label} note`).timestamp

  if (seconds === undefined) return null

  return {
    seconds,
    label,
    items: paragraphItems(
      blockOf.Paragraph({ children: dropLeading(block.children, match[0].length) }),
    ),
  }
}

const endsNotes = (block: RichContentBlock) =>
  Predicate.isTagged(block, 'Heading') ||
  Predicate.isTagged(block, 'ThematicBreak') ||
  Predicate.isTagged(block, 'Tracklist')

/**
 * Groups a mix write-up into prose and timed listening notes, in authored order. Returns null when
 * the document has neither, so ordinary write-ups render exactly as before.
 */
export const annotateMix = (
  blocks: ReadonlyArray<RichContentBlock>,
  shown: ReadonlyArray<RichContentBlock> = blocks,
): ReadonlyArray<MixNoteSection> | null => {
  const visible = new Set(shown)
  const timed = blocks.filter((block) => noteStart(block) !== null).length > 1
  const sections: Array<MixNoteSection> = []
  let prose: Array<MixNoteItem> = []
  let notes: Array<{ seconds: number; label: string; items: Array<MixNoteItem> }> = []

  const flushProse = () => {
    if (prose.length > 0) sections.push(MixNoteSection.cases.Prose.make({ items: prose }))
    prose = []
  }

  const flushNotes = () => {
    if (notes.length > 0) sections.push(MixNoteSection.cases.Notes.make({ notes }))
    notes = []
  }

  for (const block of blocks) {
    const start = timed ? noteStart(block) : null

    if (start) {
      flushProse()
      notes.push({ ...start, items: [...start.items] })
      continue
    }

    if (endsNotes(block)) flushNotes()

    if (!visible.has(block)) continue
    const current = notes.at(-1)

    if (current) current.items.push(...blockItems(block))
    else prose.push(...blockItems(block))
  }

  flushProse()
  flushNotes()

  const changed = sections.some((section) =>
    MixNoteSection.match(section, {
      Prose: ({ items }) => items.some((item) => Predicate.isTagged(item, 'Reference')),
      Notes: () => true,
    }),
  )

  return changed ? sections : null
}
