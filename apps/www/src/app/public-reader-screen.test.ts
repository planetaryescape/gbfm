import { Effect, Layer } from 'effect'
import { describe, expect, it } from 'vitest'

import { screen } from '../features/reader/fixtures.test-support'
import { PublicReaderScreen, publicReaderScreenLayer } from './public-reader-screen'

const args = { origin: 'https://preview.example.test', realm: 'fixture', slug: 'a' }

const readScreen = (fetchScreen: typeof fetch) =>
  Effect.runPromise(
    Effect.scoped(
      Effect.gen(function* () {
        const context = yield* Layer.build(publicReaderScreenLayer(fetchScreen))

        return yield* Effect.gen(function* () {
          const read = yield* PublicReaderScreen

          return yield* read(args)
        }).pipe(Effect.provide(context))
      }),
    ),
  )

describe('public reader screens', () => {
  it('uses a credential-free main-screen request and strips replies', async () => {
    const requests: Array<Request> = []

    const result = await readScreen(async (input, init) => {
      requests.push(new Request(input, init))

      return Response.json({ ...screen('a'), replies: [screen('b').post] })
    })

    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe(
      'https://preview.example.test/api/content/posts/micro/a/screen?part=main',
    )
    expect(requests[0]?.credentials).toBe('omit')
    expect(requests[0]?.redirect).toBe('error')
    expect(result.replies).toEqual([])
  })

  it.each([
    ['post', { ...screen('a'), post: { ...screen('a').post, draft: true } }],
    ['root', { ...screen('a'), root: { ...screen('a').root, draft: true } }],
    ['quote', { ...screen('a'), quote: { ...screen('a').post, draft: true } }],
    ['reply', { ...screen('a'), replies: [{ ...screen('a').post, draft: true }] }],
    ['wrong slug', screen('b')],
    ['malformed', { post: {} }],
  ])('rejects an unsafe %s response', async (_name, value) => {
    await expect(readScreen(async () => Response.json(value))).rejects.toBeDefined()
  })

  it('rejects unsuccessful responses', async () => {
    await expect(
      readScreen(async () => Response.json(screen('a'), { status: 403 })),
    ).rejects.toBeDefined()
  })
})
