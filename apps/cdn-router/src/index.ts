import * as Cause from 'effect/Cause'
import * as Effect from 'effect/Effect'
import * as Layer from 'effect/Layer'
import * as Option from 'effect/Option'

import { PRIVATE_CANVAS_PREFIX } from '../../../packages/core/src/media-preview'
import { type ImageOptions, parseImageOptions } from './image-options'
import { approvedPreviewOrigin, hasPreviewCookie, previewSession, privateResponse } from './preview'
import { type BucketName, matchRoute } from './route'
import {
  type CachedVariant,
  type EncodedVariant,
  IMAGE_CACHE_CONTROL,
  ImageTransformer,
  ImageTransformerLive,
  ImageVariantStore,
  ImageVariantStoreLive,
  ObjectStorageError,
  type VariantDescriptor,
  variantHttpEtag,
} from './variant-cache'

const corsHeaders = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET, HEAD',
  'access-control-expose-headers': 'ETag',
}

const withCors = (response: Response) => {
  for (const [name, value] of Object.entries(corsHeaders)) {
    response.headers.set(name, value)
  }

  // Uploaded documents must never execute with this origin's private-media cookies.
  // Apply even to legacy public objects and failed image-transform fallbacks.
  response.headers.set(
    'content-security-policy',
    "sandbox; default-src 'none'; style-src 'unsafe-inline'",
  )
  response.headers.set('x-content-type-options', 'nosniff')

  return response
}

const notFound = () => new Response(null, { status: 404 })

const methodNotAllowed = () =>
  new Response(null, {
    status: 405,
    headers: { Allow: 'GET, HEAD' },
  })

const isTransformableImage = (contentType: string | undefined) => {
  if (!contentType) return false
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''

  return mime.startsWith('image/') && mime !== 'image/svg+xml'
}

const etagMatches = (request: Request, etag: string | null) => {
  if (!etag) return false
  const header = request.headers.get('if-none-match')

  if (!header) return false
  const target = etag.replace(/^W\//, '')

  return header
    .split(',')
    .map((value) => value.trim().replace(/^W\//, ''))
    .some((value) => value === '*' || value === target)
}

const writeObjectHeaders = (object: R2Object, headers: Headers) => {
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)

  if (object.httpMetadata?.contentType?.startsWith('image/') && !headers.has('cache-control')) {
    headers.set('cache-control', IMAGE_CACHE_CONTROL)
  }

  for (const [name, value] of Object.entries(object.customMetadata ?? {})) {
    headers.set(`x-amz-meta-${name}`, value)
  }
}

const resolveRange = (range: R2Range, objectSize: number) => {
  if ('suffix' in range && range.suffix !== undefined) {
    const length = Math.min(range.suffix, objectSize)

    return { offset: objectSize - length, length }
  }

  const offset = 'offset' in range && range.offset !== undefined ? range.offset : 0

  const length =
    'length' in range && range.length !== undefined ? range.length : objectSize - offset

  return { offset, length }
}

const failedPreconditionStatus = (headers: Headers) =>
  headers.has('if-none-match') || headers.has('if-modified-since') ? 304 : 412

const encodedVariantResponse = (variant: EncodedVariant) =>
  withCors(
    new Response(variant.bytes, {
      status: 200,
      headers: {
        'content-type': variant.contentType,
        'content-length': String(variant.bytes.byteLength),
        'cache-control': IMAGE_CACHE_CONTROL,
        etag: variant.etag,
      },
    }),
  )

const cachedVariantResponse = (variant: CachedVariant) => {
  const headers = new Headers({
    'content-type': variant.contentType,
    'cache-control': IMAGE_CACHE_CONTROL,
    etag: variant.etag,
  })

  if (variant.contentLength !== null) headers.set('content-length', variant.contentLength)

  return withCors(new Response(variant.body, { status: 200, headers }))
}

interface ObjectTarget {
  readonly bucketName: BucketName
  readonly bucket: R2Bucket
  readonly key: string
  readonly isPrivate: boolean
}

const headObject = Effect.fn('CdnRouter.headObject')(function* (bucket: R2Bucket, key: string) {
  return yield* Effect.tryPromise({
    try: () => bucket.head(key),
    catch: (cause) => new ObjectStorageError({ operation: 'head', key, cause }),
  })
})

const getObject = Effect.fn('CdnRouter.getObject')(function* (
  bucket: R2Bucket,
  key: string,
  options: R2GetOptions,
) {
  return yield* Effect.tryPromise({
    try: () => bucket.get(key, options),
    catch: (cause) => new ObjectStorageError({ operation: 'get', key, cause }),
  })
})

const serveCachedTransform = Effect.fn('CdnRouter.serveCachedTransform')(function* (
  request: Request,
  url: URL,
  target: ObjectTarget,
  options: ImageOptions,
) {
  const head = yield* headObject(target.bucket, target.key)

  if (head === null) return Option.some(withCors(notFound()))

  if (!isTransformableImage(head.httpMetadata?.contentType)) return Option.none<Response>()

  const etag = variantHttpEtag(head.etag, options)

  if (etagMatches(request, etag)) {
    return Option.some(
      withCors(
        new Response(null, {
          status: 304,
          headers: { 'cache-control': IMAGE_CACHE_CONTROL, etag },
        }),
      ),
    )
  }

  const descriptor: VariantDescriptor = {
    url,
    bucketName: target.bucketName,
    key: target.key,
    etag: head.etag,
    options,
  }

  const store = yield* ImageVariantStore

  const hit = yield* store.get(descriptor).pipe(
    Effect.catch((error) =>
      Effect.logWarning('Variant cache lookup failed; falling back to transform').pipe(
        Effect.annotateLogs({
          layer: error.layer,
          operation: error.operation,
          cause: String(error.cause),
        }),
        Effect.as(Option.none<CachedVariant>()),
      ),
    ),
  )

  return Option.map(hit, cachedVariantResponse)
})

const transformAndPersist = Effect.fn('CdnRouter.transformAndPersist')(function* (
  url: URL,
  target: ObjectTarget,
  object: R2ObjectBody,
  options: ImageOptions,
) {
  const [input, fallback] = object.body.tee()
  const transformer = yield* ImageTransformer

  const transformed = yield* transformer.transform(input, object.etag, options).pipe(
    Effect.map(Option.some),
    Effect.catch((error) =>
      Effect.logWarning('Image transform failed; serving original').pipe(
        Effect.annotateLogs({ key: target.key, cause: String(error.cause) }),
        Effect.as(Option.none<EncodedVariant>()),
      ),
    ),
  )

  if (Option.isNone(transformed)) {
    const headers = new Headers()
    writeObjectHeaders(object, headers)

    return withCors(new Response(fallback, { headers }))
  }

  yield* Effect.tryPromise({
    try: () => fallback.cancel(),
    catch: () => undefined,
  }).pipe(Effect.ignore)

  if (!target.isPrivate) {
    const store = yield* ImageVariantStore

    const descriptor: VariantDescriptor = {
      url,
      bucketName: target.bucketName,
      key: target.key,
      etag: object.etag,
      options,
    }

    yield* store.put(descriptor, transformed.value, encodedVariantResponse)
  }

  return encodedVariantResponse(transformed.value)
})

const fetchObject = Effect.fn('CdnRouter.fetchObject')(function* (
  request: Request,
  url: URL,
  target: ObjectTarget,
) {
  const imageOptions = parseImageOptions(url)
  const isTransformRequest = request.method === 'GET' && imageOptions !== null

  if (!target.isPrivate && isTransformRequest) {
    const cached = yield* serveCachedTransform(request, url, target, imageOptions)

    if (Option.isSome(cached)) return cached.value
  }

  // Transform requests require the full source image; ignore client Range headers so
  // partial byte slices never enter env.IMAGES or poison the shared variant cache.
  const getOptions: R2GetOptions = isTransformRequest
    ? { onlyIf: request.headers }
    : { onlyIf: request.headers, range: request.headers }

  const object = yield* getObject(target.bucket, target.key, getOptions)

  if (object === null) return withCors(notFound())

  const headers = new Headers()
  writeObjectHeaders(object, headers)

  if (!('body' in object)) {
    return withCors(
      new Response(null, {
        status: failedPreconditionStatus(request.headers),
        headers,
      }),
    )
  }

  if (isTransformRequest && isTransformableImage(object.httpMetadata?.contentType)) {
    return yield* transformAndPersist(url, target, object, imageOptions)
  }

  let status = 200
  let contentLength = object.size

  if (request.headers.has('range') && object.range !== undefined) {
    const range = resolveRange(object.range, object.size)
    status = 206
    contentLength = range.length
    headers.set(
      'content-range',
      `bytes ${range.offset}-${range.offset + range.length - 1}/${object.size}`,
    )
  }

  headers.set('content-length', String(contentLength))

  return withCors(
    new Response(request.method === 'HEAD' ? null : object.body, {
      status,
      headers,
    }),
  )
})

const handlePrivateRequest = Effect.fn('CdnRouter.handlePrivateRequest')(function* (
  request: Request,
  url: URL,
  route: { readonly bucketName: BucketName; readonly bucket: R2Bucket; readonly key: string },
  env: Env,
) {
  const reply = (response: Response) => privateResponse(response, request, env)

  if (
    route.key.startsWith(PRIVATE_CANVAS_PREFIX) ||
    /[\\%]/.test(url.pathname) ||
    route.key.split('/').some((part) => part === '' || part === '.' || part === '..')
  ) {
    return reply(notFound())
  }

  if (!env.MEDIA_PREVIEW_KEY || !env.MEDIA_PREVIEW_ORIGIN) {
    return reply(new Response(null, { status: 503 }))
  }

  // /mixes must never be an unsigned alias, nor an alternate signed asset URL.
  if (!url.pathname.startsWith('/user-content/private/')) {
    return reply(new Response(null, { status: 403 }))
  }

  if (request.method === 'OPTIONS') {
    return reply(
      new Response(null, { status: approvedPreviewOrigin(request, env) !== null ? 204 : 403 }),
    )
  }

  const authorized = yield* Effect.promise(() =>
    hasPreviewCookie(request, env.MEDIA_PREVIEW_KEY ?? '', url.origin, url.pathname),
  )

  if (!authorized) return reply(new Response(null, { status: 403 }))

  if (request.method !== 'GET' && request.method !== 'HEAD') return reply(methodNotAllowed())

  return yield* fetchObject(request, url, { ...route, isPrivate: true }).pipe(
    Effect.map(reply),
    Effect.catch((error) =>
      Effect.logError('Private media fetch failed').pipe(
        Effect.annotateLogs({
          operation: error.operation,
          key: error.key,
          cause: String(error.cause),
        }),
        Effect.as(reply(new Response(null, { status: 500 }))),
      ),
    ),
  )
})

const handleRequest = Effect.fn('CdnRouter.handleRequest')(function* (request: Request, env: Env) {
  const url = new URL(request.url)

  if (url.pathname === '/preview-session') {
    return yield* Effect.promise(() => previewSession(request, env))
  }

  const route = matchRoute(url.pathname, env)

  if (route === null) return withCors(notFound())

  // Decode only to reject reserved-prefix aliases, never to select an R2 object.
  // Existing public keys retain their literal path spelling and fast public path.
  if (!route.key.startsWith('private/') && route.key.includes('%')) {
    const decoded = yield* Effect.try({
      try: () => decodeURIComponent(route.key),
      catch: (cause) => new Cause.UnknownError(cause, 'An error occurred in Effect.try'),
    }).pipe(Effect.option)

    if (Option.isSome(decoded) && decoded.value.startsWith('private/')) {
      return privateResponse(notFound(), request, env)
    }
  }

  if (route.key.startsWith('private/')) {
    return yield* handlePrivateRequest(request, url, route, env)
  }

  if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(methodNotAllowed())

  return yield* fetchObject(request, url, { ...route, isPrivate: false }).pipe(
    Effect.catch((error) =>
      Effect.logError('Public media fetch failed').pipe(
        Effect.annotateLogs({
          operation: error.operation,
          key: error.key,
          cause: String(error.cause),
        }),
        Effect.as(withCors(new Response(null, { status: 500 }))),
      ),
    ),
  )
})

export default {
  fetch(request, env, ctx?: ExecutionContext): Promise<Response> {
    const liveLayer = Layer.mergeAll(
      ImageVariantStoreLive(env.IMAGE_VARIANTS, ctx),
      ImageTransformerLive(env.IMAGES),
    )

    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- Worker fetch is the Effect application entry point.
    return Effect.runPromise(handleRequest(request, env).pipe(Effect.provide(liveLayer)))
  },
} satisfies ExportedHandler<Env>
