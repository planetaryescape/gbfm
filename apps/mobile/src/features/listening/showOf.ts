import type { Show } from '@/api/shows'

export const showOf = (
  mix: { readonly showId: string | null },
  shows: ReadonlyArray<Show>,
): Show | undefined => (mix.showId ? shows.find((show) => show.id === mix.showId) : undefined)
