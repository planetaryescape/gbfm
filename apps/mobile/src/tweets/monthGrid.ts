import type { MicroPostTimelineMonth } from '@gbfm/api/navigation'

const names = [
  'January',
  'February',
  'March',
  'April',
  'May',
  'June',
  'July',
  'August',
  'September',
  'October',
  'November',
  'December',
]

export const monthOf = (createdAt: string) => new Date(createdAt).toISOString().slice(0, 7)

export const monthGrid = (timeline: ReadonlyArray<MicroPostTimelineMonth>) => {
  const slugs = new Map(timeline.map(({ month, newestSlug }) => [month, newestSlug]))
  const years = [...new Set(timeline.map(({ month }) => month.slice(0, 4)))]

  return years
    .sort((a, b) => b.localeCompare(a))
    .map((year) => ({
      year,
      months: names.map((name, index) => {
        const month = `${year}-${String(index + 1).padStart(2, '0')}`

        return { month, name, slug: slugs.get(month) ?? null }
      }),
    }))
}
