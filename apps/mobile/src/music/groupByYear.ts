export type YearSection<Item> = {
  readonly title: string
  readonly data: ReadonlyArray<Item>
}

export const groupByYear = <Item extends { readonly createdAt: string }>(
  items: ReadonlyArray<Item>,
): ReadonlyArray<YearSection<Item>> => {
  const years = new Map<string, Array<Item>>()

  for (const item of [...items].sort((a, b) => b.createdAt.localeCompare(a.createdAt))) {
    const year = item.createdAt.slice(0, 4)
    const existing = years.get(year)

    if (existing) existing.push(item)
    else years.set(year, [item])
  }

  return [...years].map(([title, data]) => ({ title, data }))
}
