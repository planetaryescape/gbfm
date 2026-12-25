import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Option, Schema } from 'effect'

const CACHEABLE_MODELS = new Set([
  'oauthClient',
  'oauthResource',
  'oauthClientResource',
  'user',
  'oauthConsent',
  'verification',
  'oauthRefreshToken',
  'session',
])

export interface CachedResourcePolicy {
  readonly disabled: boolean | null
  readonly allowedScopes: ReadonlyArray<McpScope> | null
}

export interface CachedAccountRow {
  readonly role: unknown
  readonly banned: unknown
}

type StoredAdapterResult = object | ReadonlyArray<object> | null | undefined

export interface OAuthRequestCache {
  readonly adapterReads: Map<string, Map<string, StoredAdapterResult>>
  readonly authorizedKeys: Set<string>
  readonly epochs: Map<string, string>
  readonly resources: Map<string, CachedResourcePolicy>
  readonly accounts: Map<string, CachedAccountRow>
}

export const createOAuthRequestCache = (): OAuthRequestCache => ({
  adapterReads: new Map(),
  authorizedKeys: new Set(),
  epochs: new Map(),
  resources: new Map(),
  accounts: new Map(),
})

export const isCacheableOAuthModel = (model: string): boolean => CACHEABLE_MODELS.has(model)

interface AdapterWhereClause {
  readonly field: string
  readonly value: unknown
  readonly operator?: string | undefined
  readonly connector?: string | undefined
}

interface AdapterReadInput {
  readonly model: string
  readonly where?: ReadonlyArray<AdapterWhereClause> | undefined
  readonly select?: ReadonlyArray<string> | undefined
  readonly join?: unknown
  readonly limit?: number | undefined
  readonly offset?: number | undefined
  readonly sortBy?: { readonly field: string; readonly direction: string } | undefined
}

export const adapterReadCacheKey = (
  method: 'findOne' | 'findMany',
  input: AdapterReadInput,
): string =>
  JSON.stringify({
    m: method,
    w: (input.where ?? []).map((clause) => ({
      f: clause.field,
      o: clause.operator ?? 'eq',
      c: clause.connector ?? 'AND',
      v: clause.value instanceof Date ? { $date: clause.value.getTime() } : clause.value,
    })),
    s: input.select,
    j: input.join,
    l: input.limit,
    o: input.offset,
    b: input.sortBy,
  })

const cloneCached = <A>(value: A): A => (value === undefined ? value : structuredClone(value))

export const readCachedAdapter = <A>(
  cache: OAuthRequestCache,
  model: string,
  key: string,
): Option.Option<A> => {
  const bucket = cache.adapterReads.get(model)

  if (!bucket || !bucket.has(key)) return Option.none()

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- SAFETY: Entries under (model, key) are only written by Better Auth's adapter for that exact model and read method within this single request.
  return Option.some(cloneCached(bucket.get(key) as A))
}

export const writeCachedAdapter = <A>(
  cache: OAuthRequestCache,
  model: string,
  key: string,
  value: A,
): void => {
  let bucket = cache.adapterReads.get(model)

  if (!bucket) {
    bucket = new Map()
    cache.adapterReads.set(model, bucket)
  }

  // oxlint-disable-next-line typescript/consistent-type-assertions, typescript/no-unsafe-type-assertion -- SAFETY: Better Auth adapter read results are structured-cloneable row objects, arrays, or null.
  bucket.set(key, cloneCached(value) as StoredAdapterResult)
}

export const invalidateCachedModel = (cache: OAuthRequestCache, model: string): void => {
  cache.adapterReads.delete(model)

  if (model === 'oauthResource') {
    cache.resources.clear()
    cache.authorizedKeys.clear()
  } else if (model === 'user') {
    cache.accounts.clear()
    cache.authorizedKeys.clear()
  }
}

const ConsentIdentity = Schema.Struct({
  clientId: Schema.String,
  userId: Schema.String,
  referenceId: Schema.String,
})

export const seedCreatedConsent = <A>(cache: OAuthRequestCache, created: A): void => {
  const parsed = Schema.decodeUnknownOption(ConsentIdentity)(created)

  if (Option.isNone(parsed)) return
  const { clientId, userId, referenceId } = parsed.value

  const key = adapterReadCacheKey('findOne', {
    model: 'oauthConsent',
    where: [
      { field: 'clientId', value: clientId },
      { field: 'userId', value: userId },
      { field: 'referenceId', value: referenceId },
    ],
  })

  writeCachedAdapter(cache, 'oauthConsent', key, created)
}
