import { Redacted, Schema, Effect } from 'effect'
import { describe, expect, test } from 'vitest'

import {
  EditorialOAuthConfigInvalid,
  parseEditorialOAuthConfig,
} from '@/lib/editorial-oauth-config'
import { withTestLayer } from '@/test/effect'

import { AppleMusicAlbumProvider } from './apple-music-album.provider'
import {
  ConfigService,
  createConfig,
  StorageConfigSchema,
  WorkerConfigServiceLayer,
  type WorkerConfigBindings,
} from './config.service'

const decodeStorageConfig = Schema.decodeUnknownSync(StorageConfigSchema)

const workerBindings = (): WorkerConfigBindings => ({
  APP_STAGE: 'd1-staging',
  USER_CONTENT_BUCKET_NAME: 'user-content',
  MIXES_BUCKET_NAME: 'mixes',
  SENTRY_ENVIRONMENT: 'd1-staging',
  SpotifyClientId: 'configured',
  SpotifyClientSecret: 'configured',
  SENTRY_BACKEND_DSN: 'configured',
  VITE_PUBLIC_SENTRY_DSN: 'configured',
  OTEL_EXPORTER_OTLP_ENDPOINT: 'configured',
  OTEL_EXPORTER_OTLP_HEADERS: 'configured',
  CloudflareAnalyticsApiToken: 'test-analytics-token',
  BETTER_AUTH_SECRET: 'configured',
  BETTER_AUTH_URL: 'configured',
  StorageProvider: 'aws',
  StorageEndpoint: 'configured',
  StorageRegion: 'configured',
  StorageAccessKeyId: 'configured',
  StorageSecretAccessKey: 'configured',
  StorageSigningEndpoint: 'configured',
})

describe('Apple Music configuration', () => {
  test('keeps catalogue credentials optional when the integration is not configured', () => {
    expect(createConfig(workerBindings()).appleMusic).toBeUndefined()
  })

  test('parses Worker secret bindings and keeps the private key redacted', () => {
    const config = createConfig({
      ...workerBindings(),
      AppleMusicTeamId: 'AAAAAAAAAA',
      AppleMusicKeyId: 'BBBBBBBBBB',
      AppleMusicPrivateKey: 'synthetic-private-key',
    })

    expect(config.appleMusic?.teamId).toBe('AAAAAAAAAA')
    expect(config.appleMusic?.keyId).toBe('BBBBBBBBBB')
    expect(JSON.stringify(config.appleMusic)).not.toContain('synthetic-private-key')

    if (!config.appleMusic) throw new Error('Expected Apple Music configuration')
    expect(Redacted.value(config.appleMusic.privateKey)).toBe('synthetic-private-key')
  })

  test('isolates partial or invalid credentials to Apple imports without breaking the config layer', async () => {
    for (const values of [
      { AppleMusicPrivateKey: 'synthetic-private-key' },
      {
        AppleMusicTeamId: 'invalid-private-detail',
        AppleMusicKeyId: 'BBBBBBBBBB',
        AppleMusicPrivateKey: 'synthetic-private-key',
      },
    ]) {
      const config = await Effect.runPromise(
        withTestLayer(
          ConfigService,
          WorkerConfigServiceLayer({ ...workerBindings(), ...values, APP_STAGE: 'prod' }),
        ),
      )

      expect(config.appleMusic).toBeUndefined()
      expect(config.spotify.clientId).toBe('configured')
      expect(config.auth.betterAuthSecret).toBe('configured')
      expect(config.urls.frontend).toBe('https://goosebumps.fm')
      expect(JSON.stringify(config)).not.toContain('synthetic-private-key')
      expect(JSON.stringify(config)).not.toContain('invalid-private-detail')
      const provider = new AppleMusicAlbumProvider(config.appleMusic)

      const result = await Effect.runPromise(
        Effect.result(
          provider.fetchLinks({
            url: 'https://music.apple.com/us/album/1/77742591',
            entityType: 'album',
          }),
        ),
      )

      expect(result).toMatchObject({ failure: { provider: 'apple_music', statusCode: 503 } })
    }
  })
})

describe('editorial OAuth configuration', () => {
  test('invalid API origin diagnostics name only the field', () => {
    const error = createConfig({
      ...workerBindings(),
      SHARE_URL: 'https://user:synthetic-secret@invalid.test',
    }).mcpConfigurationError

    expect(error).toBeInstanceOf(EditorialOAuthConfigInvalid)
    expect(error?.fields).toEqual(['SHARE_URL'])
    expect(JSON.stringify(error)).not.toContain('synthetic-secret')
  })

  test('leaves plain HTTP loopback development disabled and preserves the existing auth URL', () => {
    const config = createConfig(workerBindings())
    expect(config.mcp).toBeUndefined()
    expect(config.auth.betterAuthUrl).toBe('configured')
  })

  test.each([
    'http://localhost',
    'http://127.0.0.1:3003',
    'http://[::1]:3003',
    'http://gbfm.localhost',
    'http://479-editorial-mcp.gbfm.localhost',
  ])('disables plain HTTP loopback without a configuration error: %s', (SHARE_URL) => {
    const config = createConfig({ ...workerBindings(), SHARE_URL })
    expect(config.mcp).toBeUndefined()
    expect(config.mcpConfigurationError).toBeUndefined()
    expect(config.auth.betterAuthUrl).toBe('configured')
  })

  test('uses actual generated Worker origins for non-production OAuth and browser consent', () => {
    const config = createConfig({
      ...workerBindings(),
      APP_STAGE: 'preview',
      SHARE_URL: 'https://gbfm-preview-api.example.workers.dev',
      FRONTEND_URL: 'https://gbfm-preview-www.example.workers.dev',
    })

    expect(config.mcp).toEqual({
      resourceUrl: 'https://gbfm-preview-api.example.workers.dev/mcp',
      issuer: 'https://gbfm-preview-api.example.workers.dev/auth',
    })
    expect(config.urls.frontend).toBe('https://gbfm-preview-www.example.workers.dev')
    expect(config.auth.betterAuthUrl).toBe('configured')
  })

  test('derives resource and issuer from existing API origins without identity configuration', () => {
    for (const origin of ['https://editorial.example.com', 'https://editorial-test.localhost']) {
      const config = createConfig({
        ...workerBindings(),
        SHARE_URL: `${origin}/`,
      })

      expect(config.mcp).toEqual({
        resourceUrl: `${origin}/mcp`,
        issuer: `${origin}/auth`,
      })
    }
  })

  test('isolates invalid API origins without leaking values', () => {
    for (const SHARE_URL of [
      'not-a-url',
      'http://editorial.example.com',
      'https://user:password@editorial.example.com',
      'file:///private',
    ]) {
      expect(() => parseEditorialOAuthConfig(SHARE_URL)).toThrow(EditorialOAuthConfigInvalid)
      const config = createConfig({ ...workerBindings(), SHARE_URL })
      expect(config.mcp).toBeUndefined()
      expect(config.mcpConfigurationError).toBeInstanceOf(EditorialOAuthConfigInvalid)
      expect(config.auth.betterAuthUrl).toBe('configured')
      expect(JSON.stringify(config.mcpConfigurationError)).not.toMatch(
        /password|token=secret|fragment/,
      )
    }
  })

  test('production enables MCP from its existing canonical API URL', () => {
    const config = createConfig({ ...workerBindings(), APP_STAGE: 'prod' })
    expect(config.mcp).toEqual({
      resourceUrl: 'https://api.goosebumps.fm/mcp',
      issuer: 'https://api.goosebumps.fm/auth',
    })
    expect(config.mcpConfigurationError).toBeUndefined()
  })

  test('LOCAL_DEV overrides production runtime URLs without changing APP_STAGE', () => {
    const config = createConfig({
      ...workerBindings(),
      APP_STAGE: 'prod',
      LOCAL_DEV: 'true',
      FRONTEND_URL: 'https://editorial-test.localhost',
      SHARE_URL: 'https://api.editorial-test.localhost',
    })

    expect(config.app.stage).toBe('prod')
    expect(config.app.nodeEnv).toBe('development')
    expect(config.urls.frontend).toBe('https://editorial-test.localhost')
    expect(config.urls.share).toBe('https://api.editorial-test.localhost')
  })
})

describe('StorageConfigSchema', () => {
  test('uses Worker bindings instead of SST resources', () => {
    const config = createConfig(workerBindings())

    expect(config.spotify).toEqual({ clientId: 'configured', clientSecret: 'configured' })
    expect(config.auth.betterAuthSecret).toBe('configured')
  })

  test('serves production public urls rather than localhost', () => {
    const config = createConfig({ ...workerBindings(), APP_STAGE: 'prod' })

    expect(config.urls.frontend).toBe('https://goosebumps.fm')
    expect(config.urls.share).toBe('https://api.goosebumps.fm')
  })

  test('falls back to localhost urls off production', () => {
    const config = createConfig(workerBindings())

    expect(config.urls.frontend).toBe('http://127.0.0.1:5173')
    expect(config.urls.share).toBe('http://127.0.0.1:3003')
  })

  test('lets a non-prod stage override its public urls', () => {
    const config = createConfig({
      ...workerBindings(),
      FRONTEND_URL: 'https://d1-staging.goosebumps.fm',
      SHARE_URL: 'https://api.d1-staging.goosebumps.fm',
    })

    expect(config.urls.frontend).toBe('https://d1-staging.goosebumps.fm')
    expect(config.urls.share).toBe('https://api.d1-staging.goosebumps.fm')
  })

  test('points a non-prod stage at its own deployed CDN router', () => {
    const config = createConfig({
      ...workerBindings(),
      CDN_ROUTER_URL: 'https://cdn-router-d1-staging.workers.dev',
    })

    expect(config.urls.bucketRouter).toBe('https://cdn-router-d1-staging.workers.dev')
  })

  test('keeps the production CDN domain regardless of the bound router url', () => {
    const config = createConfig({
      ...workerBindings(),
      APP_STAGE: 'prod',
      CDN_ROUTER_URL: 'https://cdn-router-prod.workers.dev',
    })

    expect(config.urls.bucketRouter).toBe('https://cdn.goosebumps.fm')
  })

  test('falls back to the production CDN when no router url is bound', () => {
    const config = createConfig(workerBindings())

    expect(config.urls.bucketRouter).toBe('https://cdn.goosebumps.fm')
  })

  test('rejects an invalid configured full email sender at the Worker config boundary', () => {
    expect(() =>
      Effect.runSync(
        withTestLayer(
          ConfigService,
          WorkerConfigServiceLayer({ ...workerBindings(), EMAIL_SENDER: 'noreply' }),
        ),
      ),
    ).toThrow()
  })

  test('rejects missing production Worker secrets', () => {
    expect(() =>
      createConfig({ ...workerBindings(), APP_STAGE: 'prod', BETTER_AUTH_SECRET: '' }),
    ).toThrow('Missing required production secrets: BETTER_AUTH_SECRET')
  })

  test('accepts AWS with ambient credentials', () => {
    expect(decodeStorageConfig({ provider: 'aws', region: 'us-east-1' })).toMatchObject({
      provider: 'aws',
      region: 'us-east-1',
    })
  })

  test('uses the R2 account ID Worker binding', () => {
    const config = createConfig({
      ...workerBindings(),
      StorageProvider: 'r2',
      R2AccountId: 'test-account',
    })

    expect(config.storage.accountId).toBe('test-account')
  })

  test('rejects R2 without its account ID', () => {
    expect(() => decodeStorageConfig({ provider: 'r2', region: 'auto' })).toThrow(
      /r2 provider requires an account ID/,
    )
  })

  test('does not serialize R2 credentials', () => {
    const accessKey = 'r2-access-key-for-test'
    const secretKey = 'r2-secret-key-for-test'

    const config = decodeStorageConfig({
      provider: 'r2',
      accountId: 'account',
      endpoint: 'https://account.r2.cloudflarestorage.com',
      region: 'auto',
      accessKeyId: Redacted.make(accessKey),
      secretAccessKey: Redacted.make(secretKey),
    })

    expect(JSON.stringify(config)).not.toContain(accessKey)
    expect(JSON.stringify(config)).not.toContain(secretKey)
  })
})
