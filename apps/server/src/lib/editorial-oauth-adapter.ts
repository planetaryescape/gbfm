import type { drizzleAdapter } from 'better-auth/adapters/drizzle'
import { APIError } from 'better-auth/api'
import { Option } from 'effect'

import { listeningAuthRequest } from './listening-room-onboarding'
import {
  adapterReadCacheKey,
  invalidateCachedModel,
  isCacheableOAuthModel,
  readCachedAdapter,
  seedCreatedConsent,
  writeCachedAdapter,
} from './oauth-request-cache'

export const editorialOAuthAdapter =
  (factory: ReturnType<typeof drizzleAdapter>): ReturnType<typeof drizzleAdapter> =>
  (options) => {
    const adapter = factory(options)

    const findOne: typeof adapter.findOne = async <T>(
      input: Parameters<typeof adapter.findOne>[0],
    ): Promise<T | null> => {
      const cache = listeningAuthRequest.getStore()?.cache

      if (!cache || !isCacheableOAuthModel(input.model)) return adapter.findOne<T>(input)
      const key = adapterReadCacheKey('findOne', input)
      const cached = readCachedAdapter<T | null>(cache, input.model, key)

      if (Option.isSome(cached)) return cached.value
      const result = await adapter.findOne<T>(input)
      writeCachedAdapter(cache, input.model, key, result)

      return result
    }

    const findMany: typeof adapter.findMany = async <T>(
      input: Parameters<typeof adapter.findMany>[0],
    ): Promise<Array<T>> => {
      const cache = listeningAuthRequest.getStore()?.cache

      if (!cache || !isCacheableOAuthModel(input.model)) return adapter.findMany<T>(input)
      const key = adapterReadCacheKey('findMany', input)
      const cached = readCachedAdapter<Array<T>>(cache, input.model, key)

      if (Option.isSome(cached)) return cached.value
      const result = await adapter.findMany<T>(input)
      writeCachedAdapter(cache, input.model, key, result)

      return result
    }

    const create: typeof adapter.create = async <T extends Record<string, unknown>, R = T>(
      input: Parameters<typeof adapter.create<T, R>>[0],
    ): Promise<R> => {
      const cache = listeningAuthRequest.getStore()?.cache

      try {
        const result = await adapter.create<T, R>(input)

        if (cache) {
          invalidateCachedModel(cache, input.model)

          if (input.model === 'oauthConsent') seedCreatedConsent(cache, result)
        }

        return result
      } catch (error) {
        if (['oauthRefreshToken', 'oauthAccessToken'].includes(input.model)) {
          const seen = new Set<unknown>()
          let cause = error

          while (cause instanceof Error && !seen.has(cause)) {
            seen.add(cause)

            if (
              /^(?:D1_ERROR: )?Editorial grant revoked(?:: SQLITE_CONSTRAINT(?: \(extended: SQLITE_CONSTRAINT_TRIGGER\))?)?$/.test(
                cause.message,
              )
            )
              throw new APIError('BAD_REQUEST', {
                error: 'invalid_grant',
                error_description: 'Editorial grant revoked',
              })
            cause = cause.cause
          }
        }

        throw error
      }
    }

    const update: typeof adapter.update = async <T>(
      input: Parameters<typeof adapter.update>[0],
    ): Promise<T | null> => {
      const result = await adapter.update<T>(input)
      const cache = listeningAuthRequest.getStore()?.cache

      if (cache) {
        invalidateCachedModel(cache, input.model)

        if (input.model === 'oauthConsent') seedCreatedConsent(cache, result)
      }

      return result
    }

    const updateMany: typeof adapter.updateMany = async (input) => {
      const result = await adapter.updateMany(input)
      const cache = listeningAuthRequest.getStore()?.cache

      if (cache) invalidateCachedModel(cache, input.model)

      return result
    }

    const remove: typeof adapter.delete = async (input) => {
      await adapter.delete(input)
      const cache = listeningAuthRequest.getStore()?.cache

      if (cache) invalidateCachedModel(cache, input.model)
    }

    const deleteMany: typeof adapter.deleteMany = async (input) => {
      const result = await adapter.deleteMany(input)
      const cache = listeningAuthRequest.getStore()?.cache

      if (cache) invalidateCachedModel(cache, input.model)

      return result
    }

    return {
      ...adapter,
      findOne,
      findMany,
      create,
      update,
      updateMany,
      delete: remove,
      deleteMany,
    }
  }
