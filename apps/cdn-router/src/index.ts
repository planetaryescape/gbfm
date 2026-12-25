import { type ImageOptions, parseImageOptions, toContentType } from './image-options'
import { approvedPreviewOrigin, hasPreviewCookie, previewSession, privateResponse } from './preview'
import { type BucketName, matchRoute } from './route'

const imageCacheControl = 'public, max-age=31536000, immutable'

const variantVersion = 'v1'

const edgeCacheName = `cdn-router-img-${variantVersion}`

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

const writeObjectHeaders = (object: R2Object, headers: Headers) => {
  object.writeHttpMetadata(headers)
  headers.set('etag', object.httpEtag)

  if (object.httpMetadata?.contentType?.startsWith('image/') && !headers.has('cache-control')) {
    headers.set('cache-control', imageCacheControl)
  }

  for (const [name, value] of Object.entries(object.customMetadata ?? {})) {
    headers.set(`x-amz-meta-${name}`, value)
  }
}

const isTransformableImage = (contentType: string | undefined) => {
  if (!contentType) return false
  const mime = contentType.split(';')[0]?.trim().toLowerCase() ?? ''

  return mime.startsWith('image/') && mime !== 'image/svg+xml'
}

const variantCacheKey = (
  bucketName: BucketName,
  key: string,
  etag: string,
  options: ImageOptions,
) =>
  `${variantVersion}/${bucketName}/${key}@${etag.replaceAll('"', '')}/${options.width}x${options.quality}.${options.format}`

const variantHttpEtag = (etag: string, options: ImageOptions) =>
  `"${variantVersion}-${etag.replaceAll('"', '')}-${options.width}-${options.quality}-${options.format}"`

const edgeVariantRequest = (url: URL, etag: string, options: ImageOptions) =>
  new Request(
    `${url.origin}${url.pathname}?v=${variantVersion}:${encodeURIComponent(etag.replaceAll('"', ''))}&w=${options.width}&q=${options.quality}&f=${options.format}`,
  )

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

const openImageCache = async (): Promise<Cache | null> => {
  try {
    return typeof caches === 'undefined' ? null : await caches.open(edgeCacheName)
  } catch {
    return null
  }
}

const schedule = async (ctx: ExecutionContext | undefined, task: Promise<unknown>) => {
  if (ctx) {
    ctx.waitUntil(task)
  } else {
    await task
  }
}

const transformImage = async (
  object: R2ObjectBody,
  images: ImagesBinding,
  options: ImageOptions,
): Promise<{ readonly response: Response; readonly transformed: boolean }> => {
  const [input, fallback] = object.body.tee()

  try {
    const transformed = await images
      .input(input)
      .transform({ width: options.width, fit: 'scale-down' })
      .output({ format: toContentType(options.format), quality: options.quality })

    const response = transformed.response()
    await fallback.cancel()
    const headers = new Headers(response.headers)
    headers.set('cache-control', imageCacheControl)
    headers.set('etag', variantHttpEtag(object.etag, options))

    return {
      response: new Response(response.body, { status: response.status, headers }),
      transformed: response.ok,
    }
  } catch {
    const headers = new Headers()
    writeObjectHeaders(object, headers)

    return {
      response: new Response(fallback, { headers }),
      transformed: false,
    }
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

interface FetchObjectTarget {
  readonly bucketName: BucketName
  readonly bucket: R2Bucket
  readonly key: string
  readonly isPrivate: boolean
}

const fetchObject = async (
  request: Request,
  target: FetchObjectTarget,
  env: Env,
  ctx?: ExecutionContext,
) => {
  const url = new URL(request.url)
  const imageOptions = parseImageOptions(url)
  const cacheableTransform = !target.isPrivate && request.method === 'GET' && imageOptions !== null

  if (cacheableTransform) {
    const head = await target.bucket.head(target.key)

    if (head === null) return withCors(notFound())

    if (isTransformableImage(head.httpMetadata?.contentType)) {
      const etag = variantHttpEtag(head.etag, imageOptions)

      if (etagMatches(request, etag)) {
        return withCors(
          new Response(null, {
            status: 304,
            headers: { 'cache-control': imageCacheControl, etag },
          }),
        )
      }

      const edgeCache = await openImageCache()
      const edgeKey = edgeVariantRequest(url, head.etag, imageOptions)
      const edgeHit = await edgeCache?.match(edgeKey).catch(() => undefined)

      if (edgeHit) return withCors(new Response(edgeHit.body, edgeHit))

      if (env.IMAGE_VARIANTS) {
        const r2Key = variantCacheKey(target.bucketName, target.key, head.etag, imageOptions)
        const cachedVariant = await env.IMAGE_VARIANTS.get(r2Key).catch(() => null)

        if (cachedVariant) {
          const headers = new Headers({
            'content-type':
              cachedVariant.httpMetadata?.contentType ?? toContentType(imageOptions.format),
            'content-length': String(cachedVariant.size),
            'cache-control': imageCacheControl,
            etag,
          })

          const hitResponse = withCors(new Response(cachedVariant.body, { status: 200, headers }))

          if (edgeCache) {
            await schedule(
              ctx,
              edgeCache.put(edgeKey, hitResponse.clone()).catch(() => undefined),
            )
          }

          return hitResponse
        }
      }
    }
  }

  // Transform requests require the full source image; ignore client Range headers so
  // partial byte slices never enter env.IMAGES or poison the shared variant cache.
  const getOptions: R2GetOptions =
    request.method === 'GET' && imageOptions !== null
      ? { onlyIf: request.headers }
      : { onlyIf: request.headers, range: request.headers }

  const object = await target.bucket.get(target.key, getOptions)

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

  if (
    request.method === 'GET' &&
    imageOptions !== null &&
    isTransformableImage(object.httpMetadata?.contentType)
  ) {
    const { response, transformed } = await transformImage(object, env.IMAGES, imageOptions)

    if (!cacheableTransform || !transformed) return withCors(response)

    const bytes = await response.arrayBuffer()
    const contentType = response.headers.get('content-type') ?? toContentType(imageOptions.format)
    const outHeaders = new Headers(response.headers)
    outHeaders.set('content-type', contentType)
    outHeaders.set('content-length', String(bytes.byteLength))
    outHeaders.set('cache-control', imageCacheControl)
    outHeaders.set('etag', variantHttpEtag(object.etag, imageOptions))

    const finalResponse = withCors(
      new Response(bytes, { status: response.status, headers: outHeaders }),
    )

    const cacheWrites: Array<Promise<unknown>> = []

    if (env.IMAGE_VARIANTS) {
      const r2Key = variantCacheKey(target.bucketName, target.key, object.etag, imageOptions)
      cacheWrites.push(
        env.IMAGE_VARIANTS.put(r2Key, bytes, {
          httpMetadata: { contentType, cacheControl: imageCacheControl },
        }).catch(() => undefined),
      )
    }

    const edgeCache = await openImageCache()

    if (edgeCache) {
      const edgeKey = edgeVariantRequest(url, object.etag, imageOptions)
      cacheWrites.push(edgeCache.put(edgeKey, finalResponse.clone()).catch(() => undefined))
    }

    if (cacheWrites.length > 0) await schedule(ctx, Promise.all(cacheWrites))

    return finalResponse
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
}

export default {
  async fetch(request, env, ctx?: ExecutionContext): Promise<Response> {
    const url = new URL(request.url)

    if (url.pathname === '/preview-session') return previewSession(request, env)
    const route = matchRoute(url.pathname, env)

    if (route === null) return withCors(notFound())

    // Decode only to reject reserved-prefix aliases, never to select an R2 object.
    // Existing public keys retain their literal path spelling and fast public path.
    if (!route.key.startsWith('private/') && route.key.includes('%')) {
      try {
        if (decodeURIComponent(route.key).startsWith('private/'))
          return privateResponse(notFound(), request, env)
      } catch {
        // Malformed escapes remain literal public R2 keys, as before.
      }
    }

    if (route.key.startsWith('private/')) {
      const reply = (response: Response) => privateResponse(response, request, env)

      if (
        /[\\%]/.test(url.pathname) ||
        route.key.split('/').some((part) => part === '' || part === '.' || part === '..')
      )
        return reply(notFound())

      if (!env.MEDIA_PREVIEW_KEY || !env.MEDIA_PREVIEW_ORIGIN)
        return reply(new Response(null, { status: 503 }))

      // /mixes must never be an unsigned alias, nor an alternate signed asset URL.
      if (!url.pathname.startsWith('/user-content/private/'))
        return reply(new Response(null, { status: 403 }))

      if (request.method === 'OPTIONS') {
        return reply(
          new Response(null, { status: approvedPreviewOrigin(request, env) !== null ? 204 : 403 }),
        )
      }

      if (!(await hasPreviewCookie(request, env.MEDIA_PREVIEW_KEY, url.origin, url.pathname)))
        return reply(new Response(null, { status: 403 }))

      if (request.method !== 'GET' && request.method !== 'HEAD') return reply(methodNotAllowed())

      try {
        return reply(await fetchObject(request, { ...route, isPrivate: true }, env, ctx))
      } catch {
        return reply(new Response(null, { status: 500 }))
      }
    }

    if (request.method !== 'GET' && request.method !== 'HEAD') return withCors(methodNotAllowed())

    return fetchObject(request, { ...route, isPrivate: false }, env, ctx)
  },
} satisfies ExportedHandler<Env>
