import type { D1Database } from '@cloudflare/workers-types'
import { sql } from 'drizzle-orm'
import { Context, Effect, Layer, Logger, Redacted, Schema } from 'effect'
import { CurrentLogAnnotations } from 'effect/References'
import { expect, test } from 'vitest'

import { oauthAccessToken, oauthRefreshToken, rateLimit } from '@/db/oauth.schema'
import { ConfigService } from '@/services/config.service'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

test.each(['native', 'cookie-without-origin', 'cookie-with-origin'])(
  'OAuth refresh crosses the production HTTP and AuthLive boundary: %s',
  async (kind) => {
    await using fixture = await createEditorialOAuthFixture()
    const clientId = await fixture.register()

    const tokens = Schema.decodeUnknownSync(OAuthTokens)(
      await (await fixture.exchange(clientId, await fixture.authorize(clientId))).json(),
    )

    const handler = createTestWebHandler(
      fixture.database,
      undefined,
      undefined,
      undefined,
      Layer.succeed(ConfigService, fixture.config),
    )

    try {
      const refresh = (token: string) => {
        const headers = new Headers({
          'content-type': 'application/x-www-form-urlencoded',
          'cf-connecting-ip': '192.0.2.81',
        })

        if (kind !== 'native') headers.set('cookie', 'disposable=not-a-session')

        if (kind === 'cookie-with-origin') headers.set('origin', fixture.config.urls.frontend)

        return handler.handler(
          new Request(`${fixture.config.mcp.issuer}/oauth2/token`, {
            method: 'POST',
            headers,
            body: new URLSearchParams({
              grant_type: 'refresh_token',
              client_id: clientId,
              refresh_token: token,
              resource: fixture.config.mcp.resourceUrl,
            }),
          }),
        )
      }

      const response = await refresh(Redacted.value(tokens.refresh_token))
      expect(response.status).toBe(200)
      const next = Schema.decodeUnknownSync(OAuthTokens)(await response.json())
      const verified = await Effect.runPromise(fixture.service.verify(next.access_token))
      expect(verified.userId).toBe('owner')
      const replay = await refresh(Redacted.value(tokens.refresh_token))
      expect(replay.status).toBe(400)
      expect(await replay.json()).toMatchObject({ error: 'invalid_grant' })
    } finally {
      await handler.dispose()
    }
  },
  20_000,
)

test('a disposable D1 rate-limit table outage escapes as HTTP 500 without consuming the refresh token', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const clientId = await fixture.register()

  const tokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (await fixture.exchange(clientId, await fixture.authorize(clientId))).json(),
  )

  await fixture.db.run(sql`ALTER TABLE rate_limit RENAME TO disposable_rate_limit_outage`)

  const handler = createTestWebHandler(
    fixture.database,
    undefined,
    undefined,
    undefined,
    Layer.succeed(ConfigService, fixture.config),
  )

  const refresh = () =>
    handler.handler(
      new Request(`${fixture.config.mcp.issuer}/oauth2/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'cf-connecting-ip': '192.0.2.82',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          refresh_token: Redacted.value(tokens.refresh_token),
          resource: fixture.config.mcp.resourceUrl,
        }),
      }),
    )

  try {
    const failed = await refresh()
    expect(failed.status).toBe(500)
    expect(await failed.text()).not.toContain(Redacted.value(tokens.refresh_token))
    await fixture.db.run(sql`ALTER TABLE disposable_rate_limit_outage RENAME TO rate_limit`)
    const recovered = await refresh()
    expect(recovered.status).toBe(200)
    const next = Schema.decodeUnknownSync(OAuthTokens)(await recovered.json())
    expect((await Effect.runPromise(fixture.service.verify(next.access_token))).userId).toBe(
      'owner',
    )

    const afterRecovery = {
      access: await fixture.db.select().from(oauthAccessToken),
      refresh: await fixture.db.select().from(oauthRefreshToken),
    }

    await fixture.db.update(rateLimit).set({ count: 1000, lastRequest: Date.now() })
    const limited = await refresh()
    expect(limited.status).toBe(429)
    expect(limited.headers.get('x-retry-after')).not.toBeNull()
    expect({
      access: await fixture.db.select().from(oauthAccessToken),
      refresh: await fixture.db.select().from(oauthRefreshToken),
    }).toEqual(afterRecovery)
  } finally {
    await handler.dispose()
  }
})

test('transient rate-limit storage failure is a private OAuth 503 and the original refresh token recovers', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const clientId = await fixture.register()

  const tokens = Schema.decodeUnknownSync(OAuthTokens)(
    await (await fixture.exchange(clientId, await fixture.authorize(clientId))).json(),
  )

  const before = {
    access: await fixture.db.select().from(oauthAccessToken),
    refresh: await fixture.db.select().from(oauthRefreshToken),
  }

  let attempts = 0
  const underlying = fixture.database

  const database: D1Database = {
    prepare: (query) => {
      if (/^insert into "rate_limit"/i.test(query) && attempts++ === 0)
        throw new Error(
          'Synthetic SQL token=private-token cookie=private-cookie header=private-header key=private-storage-key',
          { cause: new Error('D1_ERROR: Network connection lost.') },
        )

      return underlying.prepare(query)
    },
    batch: (statements) => underlying.batch(statements),
    exec: (query) => underlying.exec(query),
    withSession: (constraint) => underlying.withSession(constraint),
    dump: () => underlying.dump(),
  }

  const records: Array<unknown> = []

  const context = Context.make(
    Logger.CurrentLoggers,
    new Set([
      Logger.make(({ message, cause, fiber }) =>
        records.push({ message, cause, annotations: fiber.getRef(CurrentLogAnnotations) }),
      ),
    ]),
  )

  const handler = createTestWebHandler(
    database,
    undefined,
    undefined,
    undefined,
    Layer.succeed(ConfigService, fixture.config),
  )

  const refresh = () =>
    handler.handler(
      new Request(`${fixture.config.mcp.issuer}/oauth2/token`, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          'cf-connecting-ip': '192.0.2.83',
          origin: fixture.config.urls.frontend,
          cookie: 'synthetic=private-cookie',
        },
        body: new URLSearchParams({
          grant_type: 'refresh_token',
          client_id: clientId,
          refresh_token: Redacted.value(tokens.refresh_token),
          resource: fixture.config.mcp.resourceUrl,
        }),
      }),
      context,
    )

  try {
    const failed = await refresh()
    expect(failed.status).toBe(503)
    expect(await failed.json()).toEqual({
      error: 'temporarily_unavailable',
      error_description: 'Authentication rate-limit storage is unavailable',
    })
    expect(failed.headers.get('cache-control')).toBe('private, no-store')
    expect(failed.headers.get('pragma')).toBe('no-cache')
    expect(failed.headers.get('access-control-allow-origin')).toBe(fixture.config.urls.frontend)
    expect(attempts).toBe(1)
    expect({
      access: await fixture.db.select().from(oauthAccessToken),
      refresh: await fixture.db.select().from(oauthRefreshToken),
    }).toEqual(before)
    const serialized = JSON.stringify(records)
    expect(serialized).toContain('auth.rate_limit.storage_unavailable')
    expect(serialized).toContain('rate_limit.consume')

    for (const secret of [
      Redacted.value(tokens.refresh_token),
      'private-token',
      'private-cookie',
      'private-header',
      'private-storage-key',
      'Synthetic SQL',
      'Network connection lost',
    ])
      expect(serialized).not.toContain(secret)
    const recovered = await refresh()
    expect(recovered.status).toBe(200)
    expect(attempts).toBe(2)
    const next = Schema.decodeUnknownSync(OAuthTokens)(await recovered.json())
    expect((await Effect.runPromise(fixture.service.verify(next.access_token))).userId).toBe(
      'owner',
    )
  } finally {
    await handler.dispose()
  }
})
