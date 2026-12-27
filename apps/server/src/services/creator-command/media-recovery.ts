import { Effect } from 'effect'

import { S3Error } from '@/errors'
import type { MediaActor, MediaPublication } from '@/services/media-publication'

export interface CreatorMediaRecoveryFields {
  readonly content: string | null
  readonly url?: string | null
  readonly thumbnailUrl?: string | null
  readonly bannerImageUrl?: string | null
  readonly draft: boolean
}

export const recoverCreatorMediaPublication = Effect.fn('CreatorMedia.recoverPublication')(
  function* (options: {
    readonly media: MediaPublication
    readonly current: CreatorMediaRecoveryFields
    readonly actor: MediaActor
    readonly authorize: Effect.Effect<void, S3Error>
  }) {
    if (options.current.draft) return

    const prepared = yield* options
      .media(
        {
          content: options.current.content,
          ...(options.current.url === undefined ? undefined : { url: options.current.url }),
          thumbnailUrl: options.current.thumbnailUrl ?? null,
          bannerImageUrl: options.current.bannerImageUrl ?? null,
          draft: false,
        },
        options.actor,
        options.current,
        () => options.authorize,
      )
      .pipe(
        Effect.mapError(
          (error) =>
            new S3Error({
              message: error.message,
              operation: 'publish media',
            }),
        ),
      )

    yield* options.authorize
    yield* prepared.publish
    yield* options.authorize
  },
)
