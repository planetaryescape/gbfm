import { once } from 'node:events'
import { createServer } from 'node:http'

import { makeStaticSiteMetadata } from '@gbfm/site-metadata'
import { Predicate } from 'effect'
import { afterAll, beforeAll, expect, test } from 'vitest'

import { loadEditorialData } from './editorial'

const metadata = makeStaticSiteMetadata('Jazz', 'Jazz records.', '/editorial/jazz')

const arrivals = new Set<string>()

const allStarted = Promise.withResolvers<void>()

const originalTarget = process.env.VPS_PROXY_TARGET

const server = createServer(async (request, response) => {
  const path = new URL(request.url ?? '/', 'http://fixture.test').pathname

  if (path.endsWith('/parallel') || path === '/auth/get-session') {
    arrivals.add(path)

    if (arrivals.size === 3) allStarted.resolve()
    await allStarted.promise
  }

  response.setHeader('content-type', 'application/json')

  if (path === '/auth/get-session') {
    response.setHeader('set-cookie', 'rotation=fixture; HttpOnly')
    response.end(JSON.stringify({ user: { id: 'listener', name: 'Listener', role: 'user' } }))

    return
  }

  if (path.startsWith('/api/site-metadata/')) {
    if (path.endsWith('/unavailable')) {
      response.statusCode = 503
      response.end('{}')

      return
    }

    if (path.endsWith('/malformed')) {
      response.end('not json')

      return
    }

    response.end(JSON.stringify(metadata))

    return
  }

  if (path.endsWith('/missing')) response.statusCode = 404
  response.end(JSON.stringify({ title: 'Jazz', draft: path.endsWith('/draft') }))
})

beforeAll(async () => {
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  const address = server.address()

  if (!address || Predicate.isString(address)) throw new Error('Missing fixture address')
  process.env.VPS_PROXY_TARGET = `http://127.0.0.1:${address.port}`
})

afterAll(async () => {
  if (originalTarget === undefined) delete process.env.VPS_PROXY_TARGET
  else process.env.VPS_PROXY_TARGET = originalTarget
  server.closeAllConnections()
  server.close()
  await once(server, 'close')
})

test('loads identity, article and metadata without a serial request waterfall', async () => {
  const request = new Request('http://fixture.test/editorial/parallel', {
    headers: { cookie: 'session_token=fixture' },
  })

  const result = await loadEditorialData(request, 'parallel')
  expect(arrivals.size).toBe(3)
  expect(result.identity.principal?.id).toBe('listener')
  expect(result.identity.cookies).toEqual(['rotation=fixture; HttpOnly'])
  expect(await result.response?.json()).toEqual({ title: 'Jazz', draft: false })
  expect(result.metadata).toEqual(metadata)
}, 3000)

test.each(['unavailable', 'malformed'])(
  'metadata %s does not prevent the article loading',
  async (slug) => {
    const result = await loadEditorialData(new Request('http://fixture.test'), slug)
    expect(result.identity.principal).toBeNull()
    expect(result.response?.status).toBe(200)
    expect(result.metadata).toBeNull()
  },
)

test('retains missing article status independently of public metadata', async () => {
  const result = await loadEditorialData(new Request('http://fixture.test'), 'missing')
  expect(result.response?.status).toBe(404)
})
