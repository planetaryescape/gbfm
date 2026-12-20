import { developerToken } from '@planetaryescape/opensound/apple-effect'
import { sql } from 'drizzle-orm'
import { Effect, Layer, Match, Schema } from 'effect'
import { Tool, Toolkit } from 'effect/ai'
import { FetchHttpClient, HttpClient } from 'effect/http'

import { Database } from '@/db/layer'
import { McpAuthorization, McpAuthorizationLive, McpPermission } from '@/mcp/authorization'
import { EditorialToolError, EndpointIdentity } from '@/mcp/contracts'
import { EditorialMcpConfig } from '@/mcp/editorial'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import { ConfigService } from '@/services/config.service'
import { albumsByUpc, songsByIsrc } from '@/services/spotify-apple-music-enrichment'

const scopes = ['catalogue:read', 'providers:read'] as const

const input = Schema.Struct({
  entityType: Schema.Literals(['track', 'album']),
  entityId: Schema.NonEmptyString.check(Schema.isMaxLength(200)),
  code: Schema.String.check(Schema.isPattern(/^(?:[A-Z]{2}[A-Z0-9]{3}\d{7}|\d{12,14})$/)),
})

const stored = Schema.Struct({
  revision: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  url: Schema.String,
})

const candidate = Schema.Struct({
  id: Schema.String,
  url: Schema.String.check(
    Schema.isPattern(/^https:\/\/music\.apple\.com\/za\/[^\s\\]+$/),
    Schema.isMaxLength(2048),
  ),
  name: Schema.String,
  artistName: Schema.String,
  albumName: Schema.optional(Schema.String),
  durationInMillis: Schema.optional(Schema.Int),
  trackNumber: Schema.optional(Schema.Int),
})

const output = Schema.Struct({
  endpoint: EndpointIdentity,
  ...input.fields,
  revision: stored.fields.revision,
  spotifyUrl: Schema.String,
  lookupStatus: Schema.Literals(['complete', 'unavailable']),
  candidates: Schema.Array(candidate),
})

const unavailable = () =>
  new EditorialToolError({ code: 'unavailable', message: 'Catalogue lookup unavailable.' })

export const AppleLookupToolkit = Toolkit.make(
  Tool.make('find_apple_music_candidates', {
    description:
      'Admin read only. Supply the original Spotify track ISRC (uppercase, no separators) or album UPC for an existing GBFM entity. Returns its revision, verified Spotify URL and ZA Apple candidates with that code. An unavailable lookup retains the revision and gives no matching evidence. Check the supplied code against the returned Spotify URL and compare editions before attaching. Never writes.',
    parameters: input,
    success: output,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.OpenWorld, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.Strict, true),
)

export const AppleLookupHandlers = AppleLookupToolkit.toLayer(
  Effect.gen(function* () {
    const auth = yield* McpAuthorization
    const db = yield* Database
    const endpoint = yield* EditorialMcpConfig
    const { appleMusic } = yield* ConfigService
    const client = yield* HttpClient.HttpClient

    return {
      find_apple_music_candidates: Effect.fn('MusicRead.appleCandidates')(function* (
        request: typeof input.Type,
      ) {
        const actor = yield* auth.requireScopes(scopes)

        if (actor.role !== 'admin')
          return yield* new EditorialToolError({
            code: 'access_denied',
            message: 'Admin required.',
          })
        const { entityType, entityId, code } = request

        if ((entityType === 'album') !== /^\d+$/.test(code))
          return yield* new EditorialToolError({
            code: 'invalid_input',
            message: 'Expected track ISRC or album UPC.',
          })
        const table = sql.identifier(entityType === 'album' ? 'music_albums' : 'music_tracks')

        const rows = yield* Effect.tryPromise({
          try: () =>
            db.all(sql`select parent.revision, link.url from ${table} parent join music_entity_links link
      on link.entityId=parent.id and link.entity_type=${entityType}
      where parent.id=${entityId} and link.platform='spotify' and link.status='verified' limit 2`),
          catch: unavailable,
        })

        if (rows.length !== 1)
          return yield* new EditorialToolError({
            code: 'not_found',
            message: 'A single verified Spotify source is required.',
          })

        const row = yield* Schema.decodeUnknownEffect(stored)(rows[0]).pipe(
          Effect.mapError(unavailable),
        )

        const source = yield* parseMusicSource(row.url).pipe(Effect.mapError(unavailable))

        if (source.platform !== 'spotify' || source.sourceEntityType !== entityType)
          return yield* unavailable()

        const observation = {
          endpoint,
          ...request,
          revision: row.revision,
          spotifyUrl: source.canonicalUrl,
        }

        const failedLookup: typeof output.Type = {
          ...observation,
          lookupStatus: 'unavailable',
          candidates: [],
        }

        if (!appleMusic) return failedLookup

        const token = developerToken(appleMusic)

        const lookup = Match.value(entityType).pipe(
          Match.when('track', () =>
            Effect.gen(function* () {
              const songs = yield* songsByIsrc(code, token)

              return songs
                .filter((s) => s.attributes.isrc === code)
                .map(
                  ({
                    id,
                    attributes: { name, artistName, url, albumName, durationInMillis, trackNumber },
                  }) => ({ id, name, artistName, url, albumName, durationInMillis, trackNumber }),
                )
            }),
          ),
          Match.when('album', () =>
            albumsByUpc(code, token).pipe(
              Effect.map((albums) =>
                albums.map(({ id, attributes: { name, artistName, url } }) => ({
                  id,
                  name,
                  artistName,
                  url,
                })),
              ),
            ),
          ),
          Match.exhaustive,
        )

        return yield* lookup.pipe(
          Effect.provideService(HttpClient.HttpClient, client),
          Effect.timeout('8 seconds'),
          Effect.flatMap((candidates) =>
            Schema.decodeUnknownEffect(output)({
              ...observation,
              lookupStatus: 'complete',
              candidates,
            }),
          ),
          Effect.orElseSucceed(() => failedLookup),
        )
      }),
    }
  }),
).pipe(Layer.provide(Layer.merge(McpAuthorizationLive, FetchHttpClient.layer)))
