import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, test } from 'vitest'

let directory: string

let script: string

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'gbfm-apple-enrichment-'))
  await promisify(execFile)('bun', [
    'build',
    'src/services/spotify-apple-music-enrichment.worker.ts',
    '--target=browser',
    '--minify',
    '--outdir',
    directory,
  ])
  script = await readFile(path.join(directory, 'spotify-apple-music-enrichment.worker.js'), 'utf8')
})

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
})

test.each(['/albums', '/songs'])(
  'Workers %s lookup never forwards credentials to a redirect',
  async (route) => {
    const requests: Array<{ url: string; authorization: string | null }> = []

    const runtime = new Miniflare({
      modules: true,
      script,
      compatibilityDate: '2026-07-04',
      compatibilityFlags: ['nodejs_compat'],
      outboundService: async (request) => {
        requests.push({ url: request.url, authorization: request.headers.get('Authorization') })

        return new Response(null, {
          status: 302,
          headers: { location: 'https://unexpected.example/metadata' },
        })
      },
    })

    try {
      const response = await runtime.dispatchFetch(`https://fixture.test${route}`)
      const body = await response.json()

      expect(body).toHaveProperty('failure._tag', 'AppleHttpError')
      expect(body).toHaveProperty('failure.status', 302)
      expect(requests).toHaveLength(1)
      expect(
        requests[0]?.url.startsWith(`https://api.music.apple.com/v1/catalog/za${route}?`),
      ).toBe(true)
      expect(requests[0]?.authorization).toBe('Bearer worker-fixture-token')
    } finally {
      await runtime.dispose()
    }
  },
)
