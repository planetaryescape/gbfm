import { Effect } from 'effect'

import { publicApi } from '@/api/client'

export const getLabels = publicApi.music.pipe(Effect.flatMap((music) => music.listLabels()))

export const getLabel = Effect.fn('Labels.get')((slug: string) =>
  publicApi.music.pipe(
    Effect.flatMap((music) => music.getLabelBySlug({ params: { slug } })),
    Effect.catchTag('NotFound', () => Effect.succeed(null)),
  ),
)
