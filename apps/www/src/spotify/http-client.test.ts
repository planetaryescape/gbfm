import { expect, it } from '@effect/vitest'
import { Context, Effect, Layer } from 'effect'
import { FetchHttpClient, HttpClient } from 'effect/http'

import { siteHttpClientLayer } from '../app/http-client'
import { spotifyHttpClientLayer } from './http-client'

it.effect('keeps tracing inside GBFM without sending trace headers to Spotify', () => {
  const requests: Array<Headers> = []

  const transport = Layer.succeed(FetchHttpClient.Fetch, async (_input, init) => {
    requests.push(new Headers(init?.headers))

    return Response.json({})
  })

  return Effect.gen(function* () {
    const spotifyContext = yield* Layer.build(spotifyHttpClientLayer.pipe(Layer.provide(transport)))

    const siteContext = yield* Layer.build(
      siteHttpClientLayer(new URL('https://gbfm.localhost')).pipe(Layer.provide(transport)),
    )

    const spotify = Context.get(spotifyContext, HttpClient.HttpClient)
    const site = Context.get(siteContext, HttpClient.HttpClient)
    yield* spotify.post('https://accounts.spotify.com/api/token')
    yield* spotify.get('https://api.spotify.com/v1/me')
    yield* site.get('/api/content/posts/editorials/jazz')

    expect(requests).toHaveLength(3)
    expect(requests[0]?.has('b3')).toBe(false)
    expect(requests[0]?.has('traceparent')).toBe(false)
    expect(requests[1]?.has('b3')).toBe(false)
    expect(requests[1]?.has('traceparent')).toBe(false)
    expect(requests[2]?.get('traceparent')).toMatch(/^00-[a-f0-9]{32}-[a-f0-9]{16}-01$/)
  }).pipe(
    Effect.withSpan('spotify-cors-regression'),
    Effect.provideService(HttpClient.TracerPropagationEnabled, true),
  )
})
