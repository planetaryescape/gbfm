import { verify } from 'node:crypto'

import { AppleMusicBrowserToken, AppleMusicGroup } from '@gbfm/api/apple-music'
import { Layer, Redacted, Schema } from 'effect'
import * as FileSystem from 'effect/FileSystem'
import { HttpRouter, HttpServer } from 'effect/http'
import { HttpApi, HttpApiBuilder } from 'effect/http-api'
import * as Path from 'effect/Path'
import { expect, test } from 'vitest'

import { ConfigService, createConfig } from '@/services/config.service'
import { appleMusicCredentials, appleMusicPublicKey } from '@/test/apple-music.fixture'

import { AppleMusicHandlersLive } from './apple-music.handlers'

const origin = 'https://goosebumps.fm'

const configuration = (configured: boolean, production: boolean): Layer.Layer<ConfigService> =>
  Layer.succeed(ConfigService, {
    ...createConfig(),
    urls: { ...createConfig().urls, frontend: origin },
    app: { ...createConfig().app, nodeEnv: production ? 'production' : 'test' },
    appleMusic: configured ? appleMusicCredentials : undefined,
  })

const handler = (configured = true, production = false) =>
  HttpRouter.toWebHandler(
    HttpApiBuilder.layer(HttpApi.make('gbfm').add(AppleMusicGroup)).pipe(
      Layer.provide(AppleMusicHandlersLive),
      Layer.provideMerge(configuration(configured, production)),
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
  const web = handler(true, true)

  try {
    for (const requestOrigin of ['', 'null', 'https://evil.test', 'http://localhost:5173']) {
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

test('missing configuration disables only browser token issuance', async () => {
  const web = handler(false)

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
