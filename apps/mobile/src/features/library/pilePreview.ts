import type { ImportPreview } from '@gbfm/api/listening'
import { Data } from 'effect'

import type { PileItem } from '@/api/pile'

export type PilePreview = Data.TaggedEnum<{
  Unsupported: { readonly reason: string | null }
  Mix: { readonly url: string }
  Playlist: { readonly items: ReadonlyArray<PileItem>; readonly warnings: ReadonlyArray<string> }
}>

export const PilePreview = Data.taggedEnum<PilePreview>()

/** For one mix the server sends the link back as the title, because it does not look titles up. */
export const pilePreviewFrom = ({ items, warnings }: typeof ImportPreview.Type): PilePreview => {
  const [first, ...rest] = items

  if (!first) return PilePreview.Unsupported({ reason: warnings[0] ?? null })

  return rest.length === 0 && first.url.startsWith(first.title)
    ? PilePreview.Mix({ url: first.url })
    : PilePreview.Playlist({ items, warnings })
}
