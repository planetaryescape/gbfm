import type { RichContentDocument } from '@gbfm/rich-content/schema'

import { parseMixTitle } from './mixTitle'
import { artistSummary, tracklistOf } from './tracklist'

export type SummarisedMix = {
  readonly title: string
  readonly content: string
  readonly richContent?: RichContentDocument | undefined
  readonly artists?: ReadonlyArray<{ readonly name: string }> | undefined
  readonly creators?: ReadonlyArray<{ readonly name: string }> | undefined
}

export const creatorNames = (mix: Pick<SummarisedMix, 'artists' | 'creators'>): string | null => {
  const people = mix.artists?.length ? mix.artists : (mix.creators ?? [])

  return people.map((person) => person.name).join(', ') || null
}

export const mixSummary = (mix: SummarisedMix) => ({
  ...parseMixTitle(mix.title),
  artists: artistSummary(tracklistOf(mix)) ?? creatorNames(mix),
})
