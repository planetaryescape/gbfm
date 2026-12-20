import { Effect, Layer, Redacted } from 'effect'
import { FetchHttpClient } from 'effect/http'

import { albumsByUpc, songsByIsrc } from './spotify-apple-music-enrichment'

export default {
  async fetch(request: Request) {
    const token = Effect.succeed(Redacted.make('worker-fixture-token'))

    const lookup =
      new URL(request.url).pathname === '/songs'
        ? songsByIsrc('GBUM71029604', token).pipe(Effect.map((data) => ({ count: data.length })))
        : albumsByUpc('123456789012', token).pipe(Effect.map((data) => ({ count: data.length })))

    const result = await Effect.runPromise(
      Effect.gen(function* () {
        const context = yield* Layer.build(FetchHttpClient.layer)

        return yield* lookup.pipe(Effect.result, Effect.provideContext(context))
      }).pipe(Effect.scoped),
    )

    return Response.json(result)
  },
}
