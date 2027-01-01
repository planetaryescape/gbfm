import { AsyncLocalStorage } from 'node:async_hooks'

import type {
  AnalyticsEngineDataset,
  D1Database,
  DurableObjectNamespace,
  ExecutionContext,
  Fetcher,
  KVNamespace,
  MessageBatch,
  Queue,
  RateLimit,
  R2Bucket,
  ScheduledController,
  SendEmail,
} from '@cloudflare/workers-types'
import { resolveRequestId } from '@gbfm/core/observability/request-id'
import * as Sentry from '@sentry/cloudflare'
import { Effect, Layer, Match, Redacted, Schema, Tracer } from 'effect'
import { FetchHttpClient } from 'effect/http'

import { DatabaseLayer, makeDatabaseClient } from '@/db/layer'
import { seedLocalUsers } from '@/db/seed-local-users'
import type { NavigationLockDurableObject } from '@/durable-objects/navigation-lock.do'
import type { SpotifyImportResolverDurableObject } from '@/durable-objects/spotify-import-resolver.do'
import { DatabaseError, getErrorMessage } from '@/errors'
import { createWebHandler } from '@/http/routes'
import { localTracer, traceLocalRequest } from '@/lib/local-request-tracing'
import { MusicImportArtworkLayer } from '@/mcp/music-import/artwork'
import { McpArtworkStoreLayer } from '@/mcp/operations/staged-store'
import { McpOperationStoreLayer } from '@/mcp/operations/store'
import { regenerateSitemap } from '@/routes/redirect/seo/sitemap.service'
import { reportScheduledFailure, withSitemapCheckIn } from '@/runtime/scheduled-monitor'
import { withResolvedWorkerSentryBindings } from '@/runtime/sentry-bindings'
import { workerSentryOptions } from '@/runtime/sentry-options'
import {
  WorkerSentryEnabledLive,
  WorkerSentryEnv,
  WorkerTracingLive,
} from '@/runtime/sentry-worker'
import { AppLayer } from '@/runtime/services'
import { normalizeWorkerTraceContext, requestWithinServerSpan } from '@/runtime/trace-context'
import { dispatchScheduledJob } from '@/scheduled'
import {
  AdminTelemetryServiceLive,
  AnalyticsEngineConfig,
} from '@/services/admin-telemetry.service'
import { BoundedSpotifySnapshotsLayer } from '@/services/canonical-music-identity/spotify-bounded-transport'
import { CloudflareEmailTransportLayer } from '@/services/cloudflare-email.adapter'
import {
  ConfigService,
  WorkerConfigServiceLayerEffect,
  type WorkerConfigBindings,
} from '@/services/config.service'
import { EditorialListCacheLayer } from '@/services/editorial-list-cache'
import { expireEditorialReceipts } from '@/services/editorial-receipt-retention'
import {
  RecordingEmailTransportLayer,
  UnconfiguredEmailTransportLayer,
} from '@/services/email-transport.service'
import { MusicEntityService } from '@/services/music-entity'
import { NavigationRetentionService } from '@/services/navigation-retention.service'
import {
  PlaylistEnrichmentJob,
  PlaylistEnrichmentQueueLayer,
} from '@/services/playlist-enrichment-queue'
import {
  PlaylistStatusWorkerNotEnabled,
  dispatchPlaylistEnrichmentOutbox,
} from '@/services/playlist-import-status/outbox'
import { PlaylistTrackEnrichmentLive } from '@/services/playlist-import-status/track-enrichment-adapter'
import { processPlaylistStatusWorkerJob } from '@/services/playlist-import-status/worker-entrypoint'
import {
  settleWorkerQueueMessage,
  type WorkerQueueOutcomeLog,
} from '@/services/playlist-import-status/worker-outcome'
import { cleanupExpiredQrPdfs } from '@/services/qr-cache-cleanup'
import { QRCodeServiceLayer } from '@/services/qrcode.service'
import { processReminderJob, queryDueReminders } from '@/services/reminder-processor'
import { ReminderQueue, ReminderQueueLayer, type ReminderJob } from '@/services/reminder-queue'
import { RequestTelemetryLive } from '@/services/request-telemetry.service'
import { resolveSecretBindings, type SecretBinding } from '@/services/secrets-store.service'
import { SentryServiceLayer } from '@/services/sentry.service'
import { SignupProtectionLayer } from '@/services/signup-protection'
import { SitemapCacheLayer } from '@/services/sitemap-cache'
import {
  canonicalSpotifyImportResolverName,
  SpotifyImportResolver,
} from '@/services/spotify-import-resolver.service'
import {
  R2ObjectStoreClientLayer,
  type R2BucketCapability,
} from '@/services/storage/r2-object-store-client'

export { NavigationLockDurableObject } from '@/durable-objects/navigation-lock.do'

export { SpotifyImportResolverDurableObject } from '@/durable-objects/spotify-import-resolver.do'

// The only file that sees env, ExecutionContext, or a Cloudflare binding
// type. Every other module receives capabilities named in domain terms
// (Database, SitemapCache, ReminderQueue), never D1Database/KVNamespace/Queue
// directly.
export type ApiEnv = WorkerConfigBindings & {
  readonly APP_RELEASE: string
  readonly DB: D1Database
  readonly REQUEST_TELEMETRY: AnalyticsEngineDataset
  readonly USER_CONTENT: R2Bucket
  readonly MIXES: R2Bucket
  readonly SITEMAP: KVNamespace
  readonly REMINDERS: Queue<ReminderJob>
  readonly PLAYLIST_ENRICHMENT: Queue<PlaylistEnrichmentJob>
  readonly QR_PDF: Fetcher
  readonly EMAIL?: SendEmail
  readonly EMAIL_TRANSPORT_MODE?: 'cloudflare' | 'recording'
  readonly NAVIGATION_LOCK: DurableObjectNamespace<NavigationLockDurableObject>
  readonly SPOTIFY_IMPORT_RESOLVER: DurableObjectNamespace<SpotifyImportResolverDurableObject>
  readonly SENTRY_DSN?: string
  readonly SENTRY_ENVIRONMENT?: string
  readonly TURNSTILE_SECRET_KEY: string
  readonly TURNSTILE_HOSTNAMES: ReadonlyArray<string>
  readonly SIGNUP_RATE_LIMIT: RateLimit
}

const workerSentryEnvLive = (env: ApiEnv) =>
  Layer.succeed(WorkerSentryEnv, { dsn: env.SENTRY_DSN, environment: env.SENTRY_ENVIRONMENT })

const workerSentryServiceLive = (env: ApiEnv) =>
  SentryServiceLayer.pipe(
    Layer.provide(WorkerSentryEnabledLive),
    Layer.provide(workerSentryEnvLive(env)),
  )

const spotifyImportResolverError = (operation: string, cause: unknown) =>
  new DatabaseError({
    message: `Failed to ${operation} Spotify import resolver: ${getErrorMessage(cause)}`,
    operation,
    table: 'music_entity_links',
  })

const spotifyImportResolverLive = (env: ApiEnv) =>
  Layer.succeed(SpotifyImportResolver, {
    resolveTrack: (track) =>
      Effect.tryPromise({
        try: async () => {
          const canonicalName = canonicalSpotifyImportResolverName('track', track.trackUrl)

          const stub = env.SPOTIFY_IMPORT_RESOLVER.get(
            env.SPOTIFY_IMPORT_RESOLVER.idFromName(canonicalName),
          )

          return await stub.resolveTrack(track)
        },
        catch: (error) => spotifyImportResolverError('resolve track', error),
      }),
    resolvePlaylist: (playlist, coverImageUrl, curatorId) =>
      Effect.tryPromise({
        try: async () => {
          const canonicalName = canonicalSpotifyImportResolverName('playlist', playlist.playlistUrl)

          const stub = env.SPOTIFY_IMPORT_RESOLVER.get(
            env.SPOTIFY_IMPORT_RESOLVER.idFromName(canonicalName),
          )

          return await stub.resolvePlaylist(playlist, coverImageUrl, curatorId)
        },
        catch: (error) => spotifyImportResolverError('resolve playlist', error),
      }),
  })

interface WorkerRequestScope {
  readonly env: ApiEnv
  readonly ctx: ExecutionContext
  readonly origin: string
}

const workerRequestScope = new AsyncLocalStorage<WorkerRequestScope>()

const currentRequestScope = (): WorkerRequestScope => {
  const scope = workerRequestScope.getStore()

  if (!scope) throw new Error('Worker request scope is unavailable outside fetch')

  return scope
}

const scopedD1Database = (resolve: () => D1Database): D1Database => ({
  prepare: (query) => resolve().prepare(query),
  batch: (statements) => resolve().batch(statements),
  exec: (query) => resolve().exec(query),
  withSession: (constraintOrBookmark) => resolve().withSession(constraintOrBookmark),
  dump: () => resolve().dump(),
})

const scopedR2Bucket = (resolve: () => R2Bucket): R2BucketCapability => ({
  get: (key, options) => resolve().get(key, options),
  put: (
    key: string,
    body: Uint8Array | string,
    options: { readonly httpMetadata: { readonly contentType: string } },
  ) => resolve().put(key, body, options),
  head: (key: string) => resolve().head(key),
  delete: (key: string) => resolve().delete(key),
  list: (options?: { readonly prefix?: string; readonly cursor?: string }) =>
    resolve().list(options),
  createMultipartUpload: (
    key: string,
    options: {
      readonly httpMetadata: { readonly contentType: string }
      readonly customMetadata: Readonly<Record<string, string>>
    },
  ) => resolve().createMultipartUpload(key, options),
  resumeMultipartUpload: (key: string, uploadId: string) =>
    resolve().resumeMultipartUpload(key, uploadId),
})

const SECRETS_CACHE_TTL_MS = 5 * 60 * 1000

let cachedSecrets:
  | { readonly value: Partial<WorkerConfigBindings>; readonly expiresAt: number }
  | undefined

const resolveIsolateSecrets = (env: ApiEnv): Effect.Effect<Partial<WorkerConfigBindings>> =>
  Effect.suspend(() => {
    const now = Date.now()

    if (cachedSecrets && now < cachedSecrets.expiresAt) return Effect.succeed(cachedSecrets.value)

    // Resolve using the active request's bindings without sharing an in-flight I/O promise across requests.
    return resolveSecretBindings(env).pipe(
      Effect.tap((secrets) =>
        Effect.sync(() => {
          cachedSecrets = { value: secrets, expiresAt: Date.now() + SECRETS_CACHE_TTL_MS }
        }),
      ),
      Effect.orDie,
    )
  })

type CachedWebHandler = ReturnType<typeof createWebHandler>

let cachedWebHandler:
  | { readonly release: string; readonly stage: string; readonly webHandler: CachedWebHandler }
  | undefined

const makeIsolateWebHandler = async (env: ApiEnv): Promise<CachedWebHandler> => {
  const secrets = await Effect.runPromise(resolveIsolateSecrets(env))

  const configLive = WorkerConfigServiceLayerEffect(Effect.succeed({ ...env, ...secrets }))

  const objectStoreLive = R2ObjectStoreClientLayer({
    userContent: scopedR2Bucket(() => currentRequestScope().env.USER_CONTENT),
    mixes: scopedR2Bucket(() => currentRequestScope().env.MIXES),
  }).pipe(Layer.provide(configLive))

  const analyticsConfigLive = Layer.effect(
    AnalyticsEngineConfig,
    Effect.map(ConfigService, (config) => ({
      accountId: config.analytics.accountId,
      apiToken: config.analytics.apiToken,
      dataset: config.analytics.browserDataset,
    })),
  ).pipe(Layer.provide(configLive))

  const adminTelemetryLive = AdminTelemetryServiceLive.pipe(
    Layer.provide(analyticsConfigLive),
    Layer.provide(FetchHttpClient.layer),
  )

  const db = scopedD1Database(() => currentRequestScope().env.DB)

  return createWebHandler({
    appServicesLive: AppLayer({
      editorialListCache: EditorialListCacheLayer(caches.default, {
        get origin() {
          return currentRequestScope().origin
        },
        release: env.APP_RELEASE,
      }),
      database: DatabaseLayer(db),
      operationStore: McpOperationStoreLayer(db),
      sitemapCache: SitemapCacheLayer({
        get: (key, type) => currentRequestScope().env.SITEMAP.get(key, type),
        put: (key, value) => currentRequestScope().env.SITEMAP.put(key, value),
      }),
      spotifyImportResolver: Layer.succeed(SpotifyImportResolver, {
        resolveTrack: (track) =>
          Effect.tryPromise({
            try: async () => {
              const resolver = currentRequestScope().env.SPOTIFY_IMPORT_RESOLVER
              const canonicalName = canonicalSpotifyImportResolverName('track', track.trackUrl)
              const stub = resolver.get(resolver.idFromName(canonicalName))

              return await stub.resolveTrack(track)
            },
            catch: (error) => spotifyImportResolverError('resolve track', error),
          }),
        resolvePlaylist: (playlist, coverImageUrl, curatorId) =>
          Effect.tryPromise({
            try: async () => {
              const resolver = currentRequestScope().env.SPOTIFY_IMPORT_RESOLVER

              const canonicalName = canonicalSpotifyImportResolverName(
                'playlist',
                playlist.playlistUrl,
              )

              const stub = resolver.get(resolver.idFromName(canonicalName))

              return await stub.resolvePlaylist(playlist, coverImageUrl, curatorId)
            },
            catch: (error) => spotifyImportResolverError('resolve playlist', error),
          }),
      }),
      playlistEnrichmentQueue: PlaylistEnrichmentQueueLayer({
        send: (message) => currentRequestScope().env.PLAYLIST_ENRICHMENT.send(message),
      }),
      sentry: workerSentryServiceLive(env),
      tracing: WorkerTracingLive,
      config: configLive,
      objectStore: objectStoreLive,
      qrCode: QRCodeServiceLayer({
        fetch: (request) => currentRequestScope().env.QR_PDF.fetch(request),
      }),
      requestTelemetry: RequestTelemetryLive({
        release: env.APP_RELEASE,
        stage: env.APP_STAGE,
        writer: {
          writeDataPoint: (point) =>
            currentRequestScope().env.REQUEST_TELEMETRY.writeDataPoint(point),
        },
        localLogs: false,
        waitUntil: (delivery) => currentRequestScope().ctx.waitUntil(delivery),
      }),
      adminTelemetry: adminTelemetryLive,
      signupProtection: SignupProtectionLayer({
        secret: Redacted.make(env.TURNSTILE_SECRET_KEY),
        hostnames: env.TURNSTILE_HOSTNAMES,
        limit: async (key) =>
          (await currentRequestScope().env.SIGNUP_RATE_LIMIT.limit({ key })).success,
      }).pipe(Layer.provide(FetchHttpClient.layer)),
      emailTransport:
        env.EMAIL !== undefined
          ? CloudflareEmailTransportLayer({
              send: (message) => {
                const email = currentRequestScope().env.EMAIL

                if (!email) throw new Error('Email binding unavailable on request')

                return email.send(message)
              },
            })
          : env.EMAIL_TRANSPORT_MODE === 'recording'
            ? RecordingEmailTransportLayer
            : UnconfiguredEmailTransportLayer,
      awaitAuthContext: true,
    }),
    localTracing: false,
  })
}

const appServicesLive = (
  env: ApiEnv,
  tracing: Layer.Layer<never> = WorkerTracingLive,
  waitUntil?: (delivery: Promise<void>) => void,
  editorialOrigin?: string,
) => {
  const configLive = WorkerConfigServiceLayerEffect(
    (env.LOCAL_DEV === 'true'
      ? resolveSecretBindings(env).pipe(Effect.orDie)
      : resolveIsolateSecrets(env)
    ).pipe(
      // An unreadable secret cannot degrade to blank config: that would boot a
      // Worker with no database password and surface as confusing auth errors.
      Effect.map((secrets) => ({ ...env, ...secrets })),
    ),
  )

  const objectStoreLive = R2ObjectStoreClientLayer({
    userContent: env.USER_CONTENT,
    mixes: env.MIXES,
  }).pipe(Layer.provide(configLive))

  const analyticsConfigLive = Layer.effect(
    AnalyticsEngineConfig,
    Effect.map(ConfigService, (config) => ({
      accountId: config.analytics.accountId,
      apiToken: config.analytics.apiToken,
      dataset: config.analytics.browserDataset,
    })),
  ).pipe(Layer.provide(configLive))

  const adminTelemetryLive = AdminTelemetryServiceLive.pipe(
    Layer.provide(analyticsConfigLive),
    Layer.provide(FetchHttpClient.layer),
  )

  return AppLayer({
    ...(env.LOCAL_DEV !== 'true' && editorialOrigin
      ? {
          editorialListCache: EditorialListCacheLayer(caches.default, {
            origin: editorialOrigin,
            release: env.APP_RELEASE,
          }),
        }
      : undefined),
    database: DatabaseLayer(env.DB),
    operationStore: McpOperationStoreLayer(env.DB),
    sitemapCache: SitemapCacheLayer(env.SITEMAP),
    spotifyImportResolver: spotifyImportResolverLive(env),
    playlistEnrichmentQueue: playlistEnrichmentQueueLive(env),
    sentry: workerSentryServiceLive(env),
    tracing,
    config: configLive,
    objectStore: objectStoreLive,
    qrCode: QRCodeServiceLayer({ fetch: (request) => env.QR_PDF.fetch(request) }),
    requestTelemetry: RequestTelemetryLive({
      release: env.APP_RELEASE,
      stage: env.APP_STAGE,
      writer: env.REQUEST_TELEMETRY,
      localLogs: env.LOCAL_DEV === 'true',
      ...(waitUntil ? { waitUntil } : undefined),
    }),
    adminTelemetry: adminTelemetryLive,
    signupProtection: SignupProtectionLayer({
      secret: Redacted.make(env.TURNSTILE_SECRET_KEY),
      hostnames: env.TURNSTILE_HOSTNAMES,
      limit: async (key) => (await env.SIGNUP_RATE_LIMIT.limit({ key })).success,
    }).pipe(Layer.provide(FetchHttpClient.layer)),
    emailTransport:
      env.EMAIL !== undefined
        ? CloudflareEmailTransportLayer(env.EMAIL)
        : env.EMAIL_TRANSPORT_MODE === 'recording'
          ? RecordingEmailTransportLayer
          : UnconfiguredEmailTransportLayer,
  })
}

const reminderQueueLive = (env: ApiEnv) => ReminderQueueLayer(env.REMINDERS)

const playlistEnrichmentQueueLive = (env: ApiEnv) =>
  PlaylistEnrichmentQueueLayer(env.PLAYLIST_ENRICHMENT)

const playlistStatusServicesLive = (env: ApiEnv) => {
  const appAndArtwork = MusicImportArtworkLayer.pipe(
    Layer.provideMerge(appServicesLive(env)),
    Layer.provide(McpArtworkStoreLayer(env.DB)),
  )

  const snapshots = BoundedSpotifySnapshotsLayer.pipe(
    Layer.provideMerge(appAndArtwork),
    Layer.provide(FetchHttpClient.layer),
  )

  return PlaylistTrackEnrichmentLive.pipe(Layer.provideMerge(snapshots))
}

const enqueueDueReminders = Effect.gen(function* () {
  const dueReminders = yield* queryDueReminders
  const reminderQueue = yield* ReminderQueue

  yield* Effect.forEach(
    dueReminders,
    (reminder) =>
      reminderQueue.enqueue({
        reminderId: reminder.id,
        idempotencyKey: reminder.id,
        dueAt: reminder.reminderDate.getTime(),
      }),
    { concurrency: 5 },
  )
}).pipe(
  Effect.tapError((error) => reportScheduledFailure('reminder-sweep', error)),
  Effect.catch((error) => Effect.logError('[worker.scheduled] reminder sweep failed', { error })),
)

const runReminderSweep = (env: ApiEnv) =>
  // oxlint-disable-next-line effecttsgo/strict-effect-provide -- Scheduled dispatch is an Effect application entry point.
  Effect.provide(enqueueDueReminders, [appServicesLive(env), reminderQueueLive(env)])

const runSitemapRegeneration = (env: ApiEnv) =>
  regenerateSitemap.pipe(
    withSitemapCheckIn,
    Effect.tapError((error) => reportScheduledFailure('sitemap-regeneration', error)),
    Effect.asVoid,
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- Scheduled dispatch is an Effect application entry point.
    Effect.provide(appServicesLive(env)),
    Effect.catch((error) =>
      Effect.logError('[worker.scheduled] sitemap regeneration failed', { error }),
    ),
  )

const runMaintenanceSweep = (env: ApiEnv) =>
  Effect.gen(function* () {
    const retention = yield* NavigationRetentionService
    const report = yield* retention.sweepExpiredAnonymousSessions(new Date())
    yield* Effect.logInfo('[worker.scheduled] navigation retention sweep finished', report)
  }).pipe(
    Effect.tapError((error) => reportScheduledFailure('navigation-retention', error)),
    Effect.catch((error) =>
      Effect.logError('[worker.scheduled] navigation retention sweep failed', { error }),
    ),
    // Replaces the S3 lifecycle rule that expired `qr-pdfs/` after a day. R2
    // lifecycle rules cannot target a prefix, so the sweep does it instead.
    Effect.andThen(
      expireEditorialReceipts().pipe(
        Effect.tapError((error) => reportScheduledFailure('editorial-receipt-cleanup', error)),
        Effect.tap((report) =>
          Effect.logInfo('[worker.scheduled] editorial receipt cleanup finished', report),
        ),
        Effect.catch((error) =>
          Effect.logError('[worker.scheduled] editorial receipt cleanup failed', { error }),
        ),
        Effect.asVoid,
      ),
    ),
    Effect.andThen(
      cleanupExpiredQrPdfs.pipe(
        Effect.tapError((error) => reportScheduledFailure('qr-pdf-cleanup', error)),
        Effect.tap((report) =>
          Effect.logInfo('[worker.scheduled] qr pdf cleanup finished', report),
        ),
        Effect.catch((error) =>
          Effect.logError('[worker.scheduled] qr pdf cleanup failed', { error }),
        ),
        Effect.asVoid,
      ),
    ),
    Effect.andThen(
      dispatchPlaylistEnrichmentOutbox({ limit: 10, implementation: 'selected' }).pipe(
        Effect.tapError((error) => reportScheduledFailure('playlist-status-outbox', error)),
        Effect.tap((report) =>
          Effect.logInfo('[worker.scheduled] playlist status outbox finished', report),
        ),
        Effect.catch((error) =>
          Effect.logError('[worker.scheduled] playlist status outbox failed', { error }),
        ),
        Effect.asVoid,
      ),
    ),
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- Scheduled dispatch is an Effect application entry point.
    Effect.provide(appServicesLive(env)),
    Effect.asVoid,
  )

// Claims a reminder with a guarded UPDATE from PENDING or FAILED. FAILED is
// retry-eligible after a prior delivery invocation returns an error. Zero rows
// means another invocation owns the reminder, so this delivery can be acked.
const processReminderMessage = (env: ApiEnv, job: ReminderJob) =>
  processReminderJob(job.reminderId).pipe(
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- Queue dispatch is an Effect application entry point.
    Effect.provide(appServicesLive(env)),
  )

const processPlaylistStatusMessage = (env: ApiEnv, payload: PlaylistEnrichmentJob) =>
  Effect.gen(function* () {
    const job = yield* Schema.decodeUnknownEffect(PlaylistEnrichmentJob)(payload)

    if (job.operationId === undefined) return yield* new PlaylistStatusWorkerNotEnabled()

    const result = yield* processPlaylistStatusWorkerJob({
      operationId: job.operationId,
      dispatchAttempts: job.dispatchAttempts ?? null,
    })

    return yield* Effect.logInfo('[worker.queue] Playlist status job finished', {
      status: result.status,
      phase: 'phase' in result ? (result.phase ?? null) : null,
    })
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- Queue dispatch is an Effect application entry point.
  }).pipe(Effect.provide(playlistStatusServicesLive(env)))

const processLegacyPlaylistEnrichmentMessage = (env: ApiEnv, payload: PlaylistEnrichmentJob) =>
  Effect.gen(function* () {
    const job = yield* Schema.decodeUnknownEffect(PlaylistEnrichmentJob)(payload)

    if (job.operationId !== undefined) return yield* new PlaylistStatusWorkerNotEnabled()

    if (job.playlistId === undefined) return yield* new PlaylistStatusWorkerNotEnabled()

    const music = yield* MusicEntityService
    const startedAt = Date.now()

    const result = yield* job.reason === 'manual'
      ? music.syncPlaylistLinks(job.playlistId)
      : music.enrichPlaylistLinks(job.playlistId)

    return yield* Effect.logInfo('[worker.queue] Playlist link enrichment finished', {
      ...result,
      durationMs: Date.now() - startedAt,
    })
    // oxlint-disable-next-line effecttsgo/strict-effect-provide -- Queue dispatch is an Effect application entry point.
  }).pipe(Effect.provide(appServicesLive(env)))

type LegacyPlaylistEnrichmentError = Effect.Error<
  ReturnType<typeof processLegacyPlaylistEnrichmentMessage>
>

type StatusPlaylistEnrichmentError = Effect.Error<ReturnType<typeof processPlaylistStatusMessage>>

type PlaylistEnrichmentError = LegacyPlaylistEnrichmentError | StatusPlaylistEnrichmentError

const processPlaylistEnrichmentMessage = (
  env: ApiEnv,
  payload: PlaylistEnrichmentJob,
): Effect.Effect<void, PlaylistEnrichmentError> =>
  payload.operationId !== undefined
    ? processPlaylistStatusMessage(env, payload)
    : processLegacyPlaylistEnrichmentMessage(env, payload)

type ApiQueueJob = ReminderJob | PlaylistEnrichmentJob

const logWorkerQueueOutcome = (entry: WorkerQueueOutcomeLog) =>
  Match.value(entry.level).pipe(
    Match.when('info', () => Effect.logInfo(entry.message, entry.fields)),
    Match.when('warning', () => Effect.logWarning(entry.message, entry.fields)),
    Match.when('error', () => Effect.logError(entry.message, entry.fields)),
    Match.exhaustive,
  )

const instrumentedWorker = Sentry.withSentry<ApiEnv, ApiQueueJob>(workerSentryOptions, {
  async fetch(request: Request, env: ApiEnv, ctx: ExecutionContext): Promise<Response> {
    return ctx.tracing.enterSpan('gbfm.api.request', async (span): Promise<Response> => {
      const incomingRequestId = request.headers.get('x-request-id')
      const requestId = resolveRequestId(incomingRequestId)
      const headers = new Headers(request.headers)
      headers.set('x-request-id', requestId)
      const correlatedRequest = requestWithinServerSpan(request, headers)

      span.setAttribute('http.request.method', correlatedRequest.method)
      span.setAttribute('gbfm.request_id', requestId)
      span.setAttribute('gbfm.release', env.APP_RELEASE)
      span.setAttribute('service.name', 'api')
      const url = new URL(request.url)

      if (correlatedRequest.method === 'POST' && url.pathname === '/api/dev/seed') {
        if (env.LOCAL_DEV !== 'true') return new Response('Not Found', { status: 404 })
        const result = await seedLocalUsers(makeDatabaseClient(env.DB))

        return Response.json(result, { headers: { 'x-request-id': requestId } })
      }

      const local = env.LOCAL_DEV === 'true'

      if (!local) {
        return workerRequestScope.run({ env, ctx, origin: url.origin }, async () => {
          const cached =
            cachedWebHandler &&
            cachedWebHandler.release === env.APP_RELEASE &&
            cachedWebHandler.stage === env.APP_STAGE
              ? cachedWebHandler.webHandler
              : undefined

          const webHandler = cached ?? (await makeIsolateWebHandler(env))

          try {
            const response = await webHandler.handler(correlatedRequest)

            if (!cached && !cachedWebHandler)
              cachedWebHandler = { release: env.APP_RELEASE, stage: env.APP_STAGE, webHandler }
            else if (!cached) ctx.waitUntil(webHandler.dispose())

            const output = new Response(response.body, response)
            output.headers.set('x-request-id', requestId)

            return output
          } catch (error) {
            if (!cached) ctx.waitUntil(webHandler.dispose())
            throw error
          }
        })
      }

      const tracing = Layer.succeed(Tracer.Tracer, await localTracer())

      const webHandler = createWebHandler({
        appServicesLive: appServicesLive(
          env,
          tracing,
          (delivery) => ctx.waitUntil(delivery),
          url.origin,
        ),
        localTracing: true,
      })

      try {
        const response = await traceLocalRequest(
          () => webHandler.handler(correlatedRequest),
          (promise) => ctx.waitUntil(promise),
        )

        const output = new Response(response.body, response)
        output.headers.set('x-request-id', requestId)

        return output
      } finally {
        await webHandler.dispose()
      }
    })
  },

  scheduled(controller: ScheduledController, env: ApiEnv): Promise<void> {
    return dispatchScheduledJob(controller.cron, {
      regenerateSitemap: () => Effect.runPromise(runSitemapRegeneration(env)),
      sweepReminders: () => Effect.runPromise(runReminderSweep(env)),
      runMaintenance: () => Effect.runPromise(runMaintenanceSweep(env)),
    })
  },

  async queue(batch: MessageBatch<ApiQueueJob>, env: ApiEnv): Promise<void> {
    for (const message of batch.messages) {
      const job = message.body
      const isPlaylistJob = '_tag' in job

      const exit = isPlaylistJob
        ? await Effect.runPromiseExit(processPlaylistEnrichmentMessage(env, job))
        : await Effect.runPromiseExit(processReminderMessage(env, job))

      await settleWorkerQueueMessage({
        jobType: isPlaylistJob ? 'playlist_enrichment' : 'reminder',
        exit,
        ack: () => message.ack(),
        retry: () => message.retry(),
        log: (entry) => Effect.runPromise(logWorkerQueueOutcome(entry)),
      })
    }
  },
})

type WorkerBindings = Omit<ApiEnv, 'SENTRY_DSN'> & { readonly SENTRY_DSN?: SecretBinding }

export default withResolvedWorkerSentryBindings<WorkerBindings, ApiQueueJob>(
  normalizeWorkerTraceContext(instrumentedWorker),
)
