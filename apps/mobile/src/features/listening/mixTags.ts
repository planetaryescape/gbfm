type Tagged = { readonly tags: ReadonlyArray<string> | null }

export const mixTags = (mixes: ReadonlyArray<Tagged>): ReadonlyArray<string> => {
  const counts = new Map<string, number>()

  for (const mix of mixes)
    for (const tag of new Set(mix.tags ?? [])) counts.set(tag, (counts.get(tag) ?? 0) + 1)

  return [...counts]
    .sort(([a, aCount], [b, bCount]) => bCount - aCount || a.localeCompare(b))
    .map(([tag]) => tag)
}

export const withTag = <Mix extends Tagged>(
  mixes: ReadonlyArray<Mix>,
  tag: string | null,
): ReadonlyArray<Mix> => (tag === null ? mixes : mixes.filter((mix) => mix.tags?.includes(tag)))
