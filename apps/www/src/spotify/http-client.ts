import { Effect, Layer } from 'effect'
import { FetchHttpClient, HttpClient } from 'effect/http'

export const spotifyHttpClientLayer = HttpClient.layerMergedContext(
  Effect.map(HttpClient.HttpClient, (client) =>
    HttpClient.transformResponse(
      client,
      Effect.provideService(HttpClient.TracerPropagationEnabled, false),
    ),
  ),
).pipe(Layer.provide(FetchHttpClient.layer))
