import type { SummarisedMix } from '@/music/mixSummary'
import { tagKey } from '@/tweets/tagText'

export type ListedMix = SummarisedMix & { readonly id: string; readonly slug: string }

type MixHit = { readonly id: string; readonly slug: string; readonly title: string | null }

/** Search and profile responses leave out the tracklist, so rows use the full mix when it is known. */
export const listedMixes = (
  hits: ReadonlyArray<MixHit>,
  catalogue: ReadonlyArray<ListedMix>,
): ReadonlyArray<ListedMix> => {
  const wanted = new Set(hits.map((hit) => hit.slug))
  const known = catalogue.filter((mix) => wanted.has(mix.slug))
  const found = new Set(known.map((mix) => mix.slug))

  return [
    ...known,
    ...hits
      .filter((hit) => !found.has(hit.slug))
      .map(({ id, slug, title }) => ({ id, slug, title: title ?? slug, content: '' })),
  ]
}

export const mixesTagged = <Mix extends { readonly tags: ReadonlyArray<string> | null }>(
  mixes: ReadonlyArray<Mix>,
  tag: string,
): ReadonlyArray<Mix> => {
  const key = tagKey(tag)

  return mixes.filter((mix) => mix.tags?.some((candidate) => tagKey(candidate) === key))
}

export type TagTab = 'mixes' | 'tweets' | 'editorial'

const tagTabs: ReadonlyArray<TagTab> = ['mixes', 'tweets', 'editorial']

/** `null` means the count is not known yet, so the page waits there instead of skipping ahead. */
export const openingTab = (counts: Readonly<Record<TagTab, number | null>>): TagTab =>
  tagTabs.find((tab) => counts[tab] !== 0) ?? 'mixes'
