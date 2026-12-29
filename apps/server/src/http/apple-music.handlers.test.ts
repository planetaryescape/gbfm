import { verify } from 'node:crypto'

import { AppleMusicBrowserToken, AppleMusicGroup } from '@gbfm/api/apple-music'
import { AuthMiddleware, AuthSession } from '@gbfm/api/middleware/auth'
import { Effect, Layer, Logger, Redacted, Schema } from 'effect'
import * as FileSystem from 'effect/FileSystem'
import { HttpRouter, HttpServer } from 'effect/http'
import { HttpApi, HttpApiBuilder, HttpApiError } from 'effect/http-api'
import * as Path from 'effect/Path'
import { expect, test } from 'vitest'

import type { AppleMusicCredentials } from '@/services/apple-music-token'
import { ConfigService, createConfig } from '@/services/config.service'
import { appleMusicCredentials, appleMusicPublicKey } from '@/test/apple-music.fixture'

import { makeAppleMusicHandlers } from './apple-music.handlers'

const origin = 'https://goosebumps.fm'

const configuration = (
  credentials: AppleMusicCredentials | undefined,
  production: boolean,
): Layer.Layer<ConfigService> =>
  Layer.succeed(ConfigService, {
    ...createConfig(),
    urls: { ...createConfig().urls, frontend: origin },
    app: { ...createConfig().app, nodeEnv: production ? 'production' : 'test' },
    appleMusic: credentials,
  })

const sessions = (role: 'admin' | 'user' | null): Layer.Layer<AuthMiddleware> =>
  Layer.succeed(AuthMiddleware, (httpEffect) =>
    role === null
      ? Effect.fail(new HttpApiError.Unauthorized())
      : Effect.provideService(httpEffect, AuthSession, {
          user: { id: 'fixture', name: 'Fixture', email: 'fixture@example.test', role },
          session: { id: 'fixture', createdAt: new Date(0) },
        }),
  )

interface TokenTestOptions {
  readonly credentials?: AppleMusicCredentials | null
  readonly production?: boolean
  readonly role?: 'admin' | 'user' | null
  readonly subtle?: Pick<SubtleCrypto, 'importKey' | 'sign'>
  readonly logs?: Array<string>
}

const handler = (options: TokenTestOptions = {}) =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(HttpApi.make('gbfm').add(AppleMusicGroup)).pipe(
      Layer.provide(makeAppleMusicHandlers(options.subtle ?? crypto.subtle)),
      Layer.provide(sessions(options.role === undefined ? 'admin' : options.role)),
      Layer.provideMerge(
        configuration(
          options.credentials === null ? undefined : (options.credentials ?? appleMusicCredentials),
          options.production ?? false,
        ),
      ),
      Layer.provide(
        Logger.layer([
          Logger.map(Logger.formatStructured, (entry) => {
            options.logs?.push(JSON.stringify(entry))
          }),
        ]),
      ),
      Layer.provide(
        Layer.mergeAll(FileSystem.layerNoop({}), Path.layer).pipe(
          Layer.provideMerge(HttpServer.layerServices),
        ),
      ),
    ),
  )

test('issues a browser token bound to the requesting origin without exposing the signing key', async () => {
  const web = handler()

  try {
    const response = await web.handler(
      new Request(`${origin}/api/apple-music/token`, {
        method: 'POST',
        headers: { origin },
      }),
    )

    expect(response.status).toBe(200)
    expect(response.headers.get('cache-control')).toBe('private, no-store')
    expect(response.headers.get('vary')).toBe('Origin')
    const body: unknown = await response.json()
    const { token, expiresAt } = Schema.decodeUnknownSync(AppleMusicBrowserToken)(body)
    const [header, claims, signature] = token.split('.')

    if (!header || !claims || !signature) throw new Error('Expected a signed token')
    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      iss: 'AAAAAAAAAA',
      origin: [origin],
    })
    expect(expiresAt - Date.now()).toBeGreaterThan(11.9 * 60 * 60 * 1000)
    expect(expiresAt - Date.now()).toBeLessThanOrEqual(12 * 60 * 60 * 1000)
    expect(
      verify(
        'sha256',
        Buffer.from(`${header}.${claims}`),
        {
          key: appleMusicPublicKey,
          dsaEncoding: 'ieee-p1363',
        },
        Buffer.from(signature, 'base64url'),
      ),
    ).toBe(true)
    expect(JSON.stringify(body)).not.toContain(Redacted.value(appleMusicCredentials.privateKey))
  } finally {
    await web.dispose()
  }
})

test('rejects absent, null and foreign origins, and rejects local origins in production', async () => {
  const web = handler({ production: true })

  try {
    for (const requestOrigin of [
      '',
      'null',
      'https://evil.test',
      'http://localhost:5173',
      'http://127.0.0.1:4002',
    ]) {
      const response = await web.handler(
        new Request(`${origin}/api/apple-music/token`, {
          method: 'POST',
          headers: requestOrigin ? { origin: requestOrigin } : {},
        }),
      )

      expect(response.status).toBe(403)
      expect(await response.text()).not.toContain('token')
    }
  } finally {
    await web.dispose()
  }
})

test('supports authenticated loopback previews on arbitrary ports outside production', async () => {
  const web = handler()

  try {
    const previewOrigin = 'http://127.0.0.1:4002'

    const response = await web.handler(
      new Request(`${origin}/api/apple-music/token`, {
        method: 'POST',
        headers: { origin: previewOrigin },
      }),
    )

    expect(response.status).toBe(200)
    const { token } = Schema.decodeUnknownSync(AppleMusicBrowserToken)(await response.json())
    const claims = token.split('.')[1]

    if (!claims) throw new Error('Expected token claims')

    expect(JSON.parse(Buffer.from(claims, 'base64url').toString())).toMatchObject({
      origin: [previewOrigin],
    })
  } finally {
    await web.dispose()
  }
})

test('missing configuration disables only browser token issuance', async () => {
  const web = handler({ credentials: null })

  try {
    const response = await web.handler(
      new Request(`${origin}/api/apple-music/token`, {
        method: 'POST',
        headers: { origin },
      }),
    )

    expect(response.status).toBe(503)
    expect(await response.text()).not.toContain('PRIVATE')
  } finally {
    await web.dispose()
  }
})

test('token issuance requires an authenticated admin even with an allowlisted origin', async () => {
  for (const [role, status] of [
    [null, 401],
    ['user', 403],
  ] as const) {
    const web = handler({ role })

    try {
      const response = await web.handler(
        new Request(`${origin}/api/apple-music/token`, {
          method: 'POST',
          headers: { origin },
        }),
      )

      expect(response.status).toBe(status)
      expect(await response.text()).not.toContain('token')
    } finally {
      await web.dispose()
    }
  }
})

test('signing failures retain safe phase diagnostics without exposing credentials or raw causes', async () => {
  const privateDetail = 'private provider failure detail'

  for (const phase of ['key_import', 'sign'] as const) {
    const logs: Array<string> = []

    const subtle = {
      importKey: crypto.subtle.importKey.bind(crypto.subtle),
      sign: async () => {
        throw new Error(privateDetail)
      },
    }

    const web = handler({
      credentials:
        phase === 'key_import'
          ? { ...appleMusicCredentials, privateKey: Redacted.make(privateDetail) }
          : appleMusicCredentials,
      subtle,
      logs,
    })

    try {
      const response = await web.handler(
        new Request(`${origin}/api/apple-music/token`, {
          method: 'POST',
          headers: { origin },
        }),
      )

      expect(response.status).toBe(503)
      expect(logs.join('\n')).toContain(`(${phase})`)
      const output = `${await response.text()}\n${logs.join('\n')}`
      expect(output).not.toContain(privateDetail)
      expect(output).not.toContain(Redacted.value(appleMusicCredentials.privateKey))
    } finally {
      await web.dispose()
    }
  }
})
