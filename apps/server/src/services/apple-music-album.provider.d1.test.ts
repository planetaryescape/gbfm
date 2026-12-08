import { execFile } from 'node:child_process'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { Miniflare } from 'miniflare'
import { afterAll, beforeAll, expect, test } from 'vitest'

const album = {
  wrapperType: 'collection',
  collectionType: 'Album',
  collectionId: 77742591,
  collectionName: '-1',
  artistName: 'gel:',
  artworkUrl100: 'https://is1-ssl.mzstatic.com/image/cover/100x100bb.jpg',
}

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

test('Apple adapter uses real Workers fetch without enabling redirect-error compatibility', async () => {
  const requests: Array<string> = []

  const runtime = new Miniflare({
    modules: true,
    script,
    compatibilityDate: '2026-07-04',
    compatibilityFlags: ['nodejs_compat'],
    outboundService: async (request) => {
      requests.push(request.url)

      return Response.json({ results: [album] })
    },
  })

  try {
    const response = await runtime.dispatchFetch('https://fixture.test')
    expect(await response.json()).toMatchObject({
      success: { entityMeta: { title: '-1', artistName: 'gel:', type: 'album' } },
    })
    expect(requests).toEqual([
      'https://itunes.apple.com/lookup?id=77742591&entity=album&country=US',
    ])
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
    expect(requests).toEqual([
      'https://itunes.apple.com/lookup?id=77742591&entity=album&country=US',
    ])
  } finally {
    await runtime.dispose()
  }
})
