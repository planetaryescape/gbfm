import { Context, Effect, Layer, Option, Schema } from 'effect'
import { HttpApiError } from 'effect/http-api'

import { ConfigService } from '@/services/config.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'

const bindingSchema = Schema.Struct({ postId: Schema.String, playlistId: Schema.String })

const decodeBinding = Schema.decodeUnknownOption(bindingSchema)

export const parseCanvasPlaylistBinding = (text: string, postId: string): string | undefined => {
  let value

  try {
    value = JSON.parse(text)
  } catch {
    return undefined
  }

  const parsed = decodeBinding(value)

  if (Option.isNone(parsed)) return undefined

  if (parsed.value.postId !== postId || !parsed.value.playlistId.trim()) return undefined

  return parsed.value.playlistId
}

export interface CanvasPlaylistBinding {
  readonly resolve: (
    postId: string,
  ) => Effect.Effect<string | undefined, HttpApiError.ServiceUnavailable>
}

export const CanvasPlaylistBinding = Context.Service<CanvasPlaylistBinding>('CanvasPlaylistBinding')

export const CanvasPlaylistBindingLive = Layer.effect(
  CanvasPlaylistBinding,
  Effect.gen(function* () {
    const store = yield* ObjectStoreClient
    const config = yield* ConfigService

    return {
      resolve: (postId: string) =>
        Effect.tryPromise({
          try: async () => {
            if (!store.readObject) throw new HttpApiError.ServiceUnavailable()

            const object = await store.readObject(
              config.buckets.userContent,
              'private/canvases/boneless/playlist.json',
            )

            if (!object) return undefined

            if (object.metadata['post-id'] !== postId || object.size > 4096) {
              await object.body.cancel()

              return undefined
            }

            const text = await new Response(object.body).text()

            return parseCanvasPlaylistBinding(text, postId)
          },
          catch: () => new HttpApiError.ServiceUnavailable(),
        }),
    }
  }),
)
