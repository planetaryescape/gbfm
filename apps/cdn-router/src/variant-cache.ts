import * as Context from 'effect/Context'
import * as Data from 'effect/Data'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'

import { type ImageOptions, toContentType } from './image-options'
import type { BucketName } from './route'

export const IMAGE_CACHE_CONTROL = 'public, max-age=31536000, immutable'

const VARIANT_VERSION = 'v1'

const EDGE_CACHE_NAME = `cdn-router-img-${VARIANT_VERSION}`

export class VariantCacheError extends Data.TaggedError('VariantCacheError')<{
  readonly layer: 'edge' | 'r2'
  readonly operation: 'open' | 'get' | 'put'
  readonly cause: unknown
}> {}

export class ImageTransformError extends Data.TaggedError('ImageTransformError')<{
  readonly cause: unknown
}> {}

export class ObjectStorageError extends Data.TaggedError('ObjectStorageError')<{
  readonly operation: 'head' | 'get'
  readonly key: string
  readonly cause: unknown
}> {}

export interface VariantDescriptor {
  readonly url: URL
  readonly bucketName: BucketName
  readonly key: string
  readonly etag: string
  readonly options: ImageOptions
}

export interface CachedVariant {
  readonly body: ReadableStream<Uint8Array> | null
  readonly contentType: string
  readonly contentLength: string | null
  readonly etag: string
}

export interface EncodedVariant {
  readonly bytes: ArrayBuffer
  readonly contentType: string
  readonly etag: string
}

const cleanEtag = (etag: string) => etag.replaceAll('"', '')

export const variantR2Key = (descriptor: VariantDescriptor) =>
  `${VARIANT_VERSION}/${descriptor.bucketName}/${descriptor.key}@${cleanEtag(descriptor.etag)}/${descriptor.options.width}x${descriptor.options.quality}.${descriptor.options.format}`

export const variantHttpEtag = (etag: string, options: ImageOptions) =>
  `"${VARIANT_VERSION}-${cleanEtag(etag)}-${options.width}-${options.quality}-${options.format}"`

export const variantEdgeRequest = (descriptor: VariantDescriptor) =>
  new Request(
    `${descriptor.url.origin}${descriptor.url.pathname}?v=${VARIANT_VERSION}:${encodeURIComponent(cleanEtag(descriptor.etag))}&w=${descriptor.options.width}&q=${descriptor.options.quality}&f=${descriptor.options.format}`,
  )

const openEdgeCache = Effect.fn('ImageVariantStore.openEdgeCache')(function* () {
  if (typeof caches === 'undefined') return Option.none<Cache>()

  return yield* Effect.tryPromise({
    try: () => caches.open(EDGE_CACHE_NAME),
    catch: (cause) => new VariantCacheError({ layer: 'edge', operation: 'open', cause }),
  }).pipe(Effect.map(Option.some))
})

const scheduleTask = (
  ctx: ExecutionContext | undefined,
  effect: Effect.Effect<void, VariantCacheError>,
): Effect.Effect<void> => {
  const safe = effect.pipe(
    Effect.catch((error) =>
      Effect.logWarning('Variant cache write failed').pipe(
        Effect.annotateLogs({
          layer: error.layer,
          operation: error.operation,
          cause: String(error.cause),
        }),
      ),
    ),
  )

  if (ctx) {
    return Effect.sync(() => {
      ctx.waitUntil(Effect.runPromise(safe))
    })
  }

  return safe
}

export class ImageVariantStore extends Context.Service<
  ImageVariantStore,
  {
    readonly get: (
      descriptor: VariantDescriptor,
    ) => Effect.Effect<Option.Option<CachedVariant>, VariantCacheError>
    readonly put: (
      descriptor: VariantDescriptor,
      variant: EncodedVariant,
      buildCacheResponse: (variant: EncodedVariant) => Response,
    ) => Effect.Effect<void>
  }
>()('CdnRouter/ImageVariantStore') {}

export const ImageVariantStoreLive = (
  variantsBucket: R2Bucket | undefined,
  ctx?: ExecutionContext,
) =>
  Layer.succeed(ImageVariantStore, {
    get: Effect.fn('ImageVariantStore.get')(function* (descriptor: VariantDescriptor) {
      const edgeCache = yield* openEdgeCache().pipe(
        Effect.catch((error) =>
          Effect.logWarning('Edge cache unavailable').pipe(
            Effect.annotateLogs({ operation: error.operation, cause: String(error.cause) }),
            Effect.as(Option.none<Cache>()),
          ),
        ),
      )

      const edgeKey = variantEdgeRequest(descriptor)
      const etag = variantHttpEtag(descriptor.etag, descriptor.options)

      if (Option.isSome(edgeCache)) {
        const edgeHit = yield* Effect.tryPromise({
          try: () => edgeCache.value.match(edgeKey),
          catch: (cause) => new VariantCacheError({ layer: 'edge', operation: 'get', cause }),
        }).pipe(
          Effect.catch((error) =>
            Effect.logWarning('Edge cache match failed').pipe(
              Effect.annotateLogs({ cause: String(error.cause) }),
              Effect.as(undefined),
            ),
          ),
        )

        if (edgeHit) {
          return Option.some<CachedVariant>({
            body: edgeHit.body,
            contentType:
              edgeHit.headers.get('content-type') ?? toContentType(descriptor.options.format),
            contentLength: edgeHit.headers.get('content-length'),
            etag: edgeHit.headers.get('etag') ?? etag,
          })
        }
      }

      if (!variantsBucket) return Option.none<CachedVariant>()

      const r2Hit = yield* Effect.tryPromise({
        try: () => variantsBucket.get(variantR2Key(descriptor)),
        catch: (cause) => new VariantCacheError({ layer: 'r2', operation: 'get', cause }),
      })

      if (!r2Hit) return Option.none<CachedVariant>()

      const contentType =
        r2Hit.httpMetadata?.contentType ?? toContentType(descriptor.options.format)

      const contentLength = String(r2Hit.size)

      if (Option.isSome(edgeCache)) {
        const [clientBody, edgeBody] = r2Hit.body.tee()

        const edgeResponse = new Response(edgeBody, {
          status: 200,
          headers: {
            'content-type': contentType,
            'content-length': contentLength,
            'cache-control': IMAGE_CACHE_CONTROL,
            etag,
          },
        })

        yield* scheduleTask(
          ctx,
          Effect.tryPromise({
            try: () => edgeCache.value.put(edgeKey, edgeResponse),
            catch: (cause) => new VariantCacheError({ layer: 'edge', operation: 'put', cause }),
          }),
        )

        return Option.some<CachedVariant>({
          body: clientBody,
          contentType,
          contentLength,
          etag,
        })
      }

      return Option.some<CachedVariant>({
        body: r2Hit.body,
        contentType,
        contentLength,
        etag,
      })
    }),

    put: Effect.fn('ImageVariantStore.put')(function* (
      descriptor: VariantDescriptor,
      variant: EncodedVariant,
      buildCacheResponse: (variant: EncodedVariant) => Response,
    ) {
      const writes: Array<Effect.Effect<void, VariantCacheError>> = []

      if (variantsBucket) {
        writes.push(
          Effect.tryPromise({
            try: () =>
              variantsBucket.put(variantR2Key(descriptor), variant.bytes, {
                httpMetadata: {
                  contentType: variant.contentType,
                  cacheControl: IMAGE_CACHE_CONTROL,
                },
              }),
            catch: (cause) => new VariantCacheError({ layer: 'r2', operation: 'put', cause }),
          }).pipe(Effect.asVoid),
        )
      }

      const edgeCache = yield* openEdgeCache().pipe(
        Effect.catch(() => Effect.succeed(Option.none<Cache>())),
      )

      if (Option.isSome(edgeCache)) {
        const edgeKey = variantEdgeRequest(descriptor)
        const response = buildCacheResponse(variant)

        writes.push(
          Effect.tryPromise({
            try: () => edgeCache.value.put(edgeKey, response),
            catch: (cause) => new VariantCacheError({ layer: 'edge', operation: 'put', cause }),
          }),
        )
      }

      if (writes.length === 0) return

      yield* scheduleTask(ctx, Effect.all(writes, { concurrency: 'unbounded' }).pipe(Effect.asVoid))
    }),
  })

export class ImageTransformer extends Context.Service<
  ImageTransformer,
  {
    readonly transform: (
      input: ReadableStream<Uint8Array>,
      etag: string,
      options: ImageOptions,
    ) => Effect.Effect<EncodedVariant, ImageTransformError>
  }
>()('CdnRouter/ImageTransformer') {}

export const ImageTransformerLive = (images: ImagesBinding) =>
  Layer.succeed(ImageTransformer, {
    transform: Effect.fn('ImageTransformer.transform')(function* (
      input: ReadableStream<Uint8Array>,
      etag: string,
      options: ImageOptions,
    ) {
      const response = yield* Effect.tryPromise({
        try: async () => {
          const transformed = await images
            .input(input)
            .transform({ width: options.width, fit: 'scale-down' })
            .output({ format: toContentType(options.format), quality: options.quality })

          return transformed.response()
        },
        catch: (cause) => new ImageTransformError({ cause }),
      })

      if (!response.ok) {
        return yield* new ImageTransformError({ cause: `Transform returned ${response.status}` })
      }

      const bytes = yield* Effect.tryPromise({
        try: () => response.arrayBuffer(),
        catch: (cause) => new ImageTransformError({ cause }),
      })

      return {
        bytes,
        contentType: response.headers.get('content-type') ?? toContentType(options.format),
        etag: variantHttpEtag(etag, options),
      }
    }),
  })
