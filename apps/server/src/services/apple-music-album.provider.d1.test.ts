import { execFile } from 'node:child_process'
import { verify } from 'node:crypto'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { Redacted } from 'effect'
import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, test } from 'vitest'

import {
  appleMusicAlbum as album,
  appleMusicCredentials,
  appleMusicPublicKey,
} from '../test/apple-music.fixture'

let directory: string

let script: string

beforeAll(async () => {
  directory = await mkdtemp(path.join(tmpdir(), 'gbfm-apple-runtime-'))
  await promisify(execFile)('bun', [
    'build',
    'src/test/apple-music-album.worker.ts',
    '--target=browser',
    '--minify',
    '--outdir',
    directory,
  ])
  script = await readFile(path.join(directory, 'apple-music-album.worker.js'), 'utf8')
})

afterAll(async () => {
  if (directory) await rm(directory, { recursive: true, force: true })
})

test('Apple adapter signs valid ES256 tokens and uses real Workers fetch with production compatibility', async () => {
  const requests: Array<string> = []
  const signatures: Array<boolean> = []

  const runtime = new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2026-07-04',
    compatibilityFlags: ['nodejs_compat'],
    bindings: { APPLE_MUSIC_PRIVATE_KEY: Redacted.value(appleMusicCredentials.privateKey) },
    outboundService: async (request) => {
      requests.push(request.url)

      const parts = request.headers.get('Authorization')?.slice(7).split('.')

      if (!parts?.[0] || !parts[1] || !parts[2]) throw new Error('Expected developer JWT')
      signatures.push(
        verify(
          'sha256',
          Buffer.from(`${parts[0]}.${parts[1]}`),
          { key: appleMusicPublicKey, dsaEncoding: 'ieee-p1363' },
          Buffer.from(parts[2], 'base64url'),
        ),
      )

      return Response.json({ data: [album] })
    },
  })

  try {
    const response = await runtime.dispatchFetch('https://fixture.test')
    expect(await response.json()).toMatchObject({
      success: { entityMeta: { title: '-1', artistName: 'gel:', type: 'album' } },
    })
    expect(requests).toEqual(['https://api.music.apple.com/v1/catalog/us/albums/77742591'])
    expect(signatures).toEqual([true])
  } finally {
    await runtime.dispose()
  }
})

test('Workers fetch rejects Apple lookup redirects without contacting the redirect destination', async () => {
  const requests: Array<string> = []

  const runtime = new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2026-07-04',
    compatibilityFlags: ['nodejs_compat'],
    bindings: { APPLE_MUSIC_PRIVATE_KEY: Redacted.value(appleMusicCredentials.privateKey) },
    outboundService: async (request) => {
      requests.push(request.url)

      return new Response(null, {
        status: 302,
        headers: { location: 'https://unexpected.example/metadata' },
      })
    },
  })

  try {
    const response = await runtime.dispatchFetch('https://fixture.test')
    expect(await response.json()).toMatchObject({
      failure: { provider: 'apple_music', statusCode: 302 },
    })
    expect(requests).toEqual(['https://api.music.apple.com/v1/catalog/us/albums/77742591'])
  } finally {
    await runtime.dispose()
  }
})
