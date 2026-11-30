import { afterEach, expect, it, vi } from 'vitest'

import {
  connectionCookies,
  connectionQuery,
  renderConnection,
  withConnectionApi,
} from '../../features/connect/http.test-support'

afterEach(() => vi.unstubAllEnvs())

it('loads expanded-scope consent metadata while client and session responses are pending', async () => {
  const metadataRequested = Promise.withResolvers<void>()

  await withConnectionApi(
    async ({ path }) => {
      if (path === '/.well-known/oauth-protected-resource/mcp') {
        metadataRequested.resolve()

        return Response.json({ scopes_supported: ['posts:read', 'drafts:write'] })
      }

      await metadataRequested.promise

      if (path === '/auth/oauth2/public-client-prelogin')
        return connectionCookies(Response.json({ client_name: 'Disposable client' }), [
          'client_context=disposable; HttpOnly',
        ])

      if (path === '/auth/get-session')
        return connectionCookies(
          Response.json({ user: { name: 'Disposable Editor', email: 'editor@example.test' } }),
          ['session_token=disposable; HttpOnly'],
        )

      return new Response(null, { status: 404 })
    },
    async (calls) => {
      try {
        const response = await renderConnection(
          new Request(`https://www.test/connect/gbfm/consent?${connectionQuery(true)}`, {
            signal: AbortSignal.timeout(2000),
            headers: { cookie: 'session_token=disposable' },
          }),
        )

        expect(response.status).toBe(200)
        const html = await response.text()
        expect(html).toContain('Disposable client')
        expect(html).toContain('editor@example.test')
        expect(html).toContain('Allow connection')
        expect(response.headers.getSetCookie()).toEqual([
          'client_context=disposable; HttpOnly',
          'session_token=disposable; HttpOnly',
        ])
        expect(calls.map(({ path }) => path).sort()).toEqual([
          '/.well-known/oauth-protected-resource/mcp',
          '/auth/get-session',
          '/auth/oauth2/public-client-prelogin',
        ])
        expect(calls.every(({ cookie }) => cookie === 'session_token=disposable')).toBe(true)
      } finally {
        metadataRequested.resolve()
      }
    },
  )
})

it('does not request resource metadata for base-scope consent', async () => {
  await withConnectionApi(
    ({ path }) => {
      if (path === '/auth/oauth2/public-client-prelogin')
        return Response.json({ client_name: 'Disposable client' })

      if (path === '/auth/get-session')
        return Response.json({ user: { name: 'Disposable Editor', email: 'editor@example.test' } })

      return new Response(null, { status: 500 })
    },
    async (calls) => {
      const response = await renderConnection(
        new Request(`https://www.test/connect/gbfm/consent?${connectionQuery()}`),
      )

      expect(response.status).toBe(200)
      expect(await response.text()).toContain('Allow connection')
      expect(calls.map(({ path }) => path).sort()).toEqual([
        '/auth/get-session',
        '/auth/oauth2/public-client-prelogin',
      ])
    },
  )
})

it.each([
  { clientStatus: 200, expectedStatus: 502 },
  { clientStatus: 400, expectedStatus: 400 },
])(
  'fails closed with unavailable metadata and client status $clientStatus',
  async ({ clientStatus, expectedStatus }) => {
    await withConnectionApi(
      ({ path }) => {
        if (path === '/auth/oauth2/public-client-prelogin')
          return Response.json({ client_name: 'Disposable client' }, { status: clientStatus })

        if (path === '/auth/get-session')
          return Response.json({
            user: { name: 'Disposable Editor', email: 'editor@example.test' },
          })

        return new Response(null, { status: 503 })
      },
      async () => {
        const response = await renderConnection(
          new Request(`https://www.test/connect/gbfm/consent?${connectionQuery(true)}`),
        )

        expect(response.status).toBe(expectedStatus)
        expect(await response.text()).not.toContain('Allow connection')
      },
    )
  },
)
