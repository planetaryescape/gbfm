import type { EditorialSummary } from '@/api/editorials'
import { isSharedDefaultCover } from '@/music/artwork'

export const splitFeatured = (posts: ReadonlyArray<EditorialSummary>) => {
  const featured =
    posts.find(({ thumbnailUrl }) => thumbnailUrl && !isSharedDefaultCover(thumbnailUrl)) ?? null

  return { featured, rest: posts.filter((post) => post !== featured) }
}
