import type * as Sentry from '@sentry/cloudflare'
import { Data, Effect, Predicate } from 'effect'

import type { SecretBinding } from '@/services/secrets-store.service'

type SentryBindings = { readonly SENTRY_DSN?: SecretBinding }

type Resolved<Env> = Omit<Env, 'SENTRY_DSN'> & { readonly SENTRY_DSN?: string }

type Worker<Env, Message> = Pick<
  ReturnType<typeof Sentry.withSentry<Env, Message>>,
  'fetch' | 'scheduled' | 'queue'
>

class SentrySecretUnavailable extends Data.TaggedError('SentrySecretUnavailable') {}

export const resolveWorkerSentryBindings = <Env extends SentryBindings>(
  env: Env,
): Effect.Effect<Resolved<Env>> => {
  const { SENTRY_DSN: binding, ...rest } = env

  if (binding === undefined) return Effect.succeed(rest)

  if (Predicate.isString(binding)) return Effect.succeed({ ...rest, SENTRY_DSN: binding })

  return Effect.tryPromise({
    try: () => binding.get(),
    catch: () => new SentrySecretUnavailable(),
  }).pipe(
    Effect.timeout('1 second'),
    Effect.catchTag('TimeoutError', () => Effect.fail(new SentrySecretUnavailable())),
    Effect.map((dsn) => ({ ...rest, SENTRY_DSN: dsn })),
    Effect.catchTag('SentrySecretUnavailable', () =>
      Effect.as(Effect.logWarning('sentry.secret.unavailable'), rest),
    ),
  )
}

const SENTRY_DSN_CACHE_TTL_MS = 5 * 60 * 1000

export const withResolvedWorkerSentryBindings = <Env extends SentryBindings, Message>(
  worker: Worker<Resolved<Env>, Message>,
): Worker<Env, Message> => {
  const resolved: Worker<Env, Message> = {}
  let cachedDsn: { readonly value: string; readonly expiresAt: number } | undefined

  const resolveEnv = async (env: Env): Promise<Resolved<Env>> => {
    const binding = env.SENTRY_DSN

    if (binding === undefined || Predicate.isString(binding))
      return Effect.runPromise(resolveWorkerSentryBindings(env))

    const now = Date.now()

    if (cachedDsn && now < cachedDsn.expiresAt) return { ...env, SENTRY_DSN: cachedDsn.value }

    // Resolve using the active request's binding without sharing an in-flight I/O promise across requests.
    const next = await Effect.runPromise(resolveWorkerSentryBindings(env))

    if (next.SENTRY_DSN !== undefined)
      cachedDsn = {
        value: next.SENTRY_DSN,
        expiresAt: Date.now() + SENTRY_DSN_CACHE_TTL_MS,
      }

    return next
  }

  if (worker.fetch) {
    const fetch = worker.fetch
    resolved.fetch = async (request, env, context) =>
      fetch.call(worker, request, await resolveEnv(env), context)
  }

  if (worker.scheduled) {
    const scheduled = worker.scheduled
    resolved.scheduled = async (controller, env, context) =>
      scheduled.call(worker, controller, await resolveEnv(env), context)
  }

  if (worker.queue) {
    const queue = worker.queue
    resolved.queue = async (batch, env, context) =>
      queue.call(worker, batch, await resolveEnv(env), context)
  }

  return resolved
}
