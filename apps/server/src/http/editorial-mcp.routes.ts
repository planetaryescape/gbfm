import { oauthProviderAuthServerMetadata } from '@better-auth/oauth-provider'
import { McpScope } from '@gbfm/core/editorial-mcp'
import { eq } from 'drizzle-orm'
import { Context, Effect, Layer, Match, Option, Predicate, Redacted, Schema, Stream } from 'effect'
import { McpSchema, type Tool, type Toolkit } from 'effect/ai'
import { HttpRouter, HttpServerRequest, HttpServerResponse } from 'effect/http'

import { Database } from '@/db/layer'
import { oauthResource } from '@/db/oauth.schema'
import { Auth } from '@/lib/auth'
import {
  AdminReadServiceLayer,
  AdminReadToolHandlersLayer,
  AdminReadToolkit,
} from '@/mcp/admin-read'
import { McpAuthorizationLive, McpPermission } from '@/mcp/authorization'
import {
  CatalogueDeleteHandlersLayer,
  CatalogueDeleteToolkit,
} from '@/mcp/catalogue-delete/toolkit'
import { CatalogueQualityServiceLayer } from '@/mcp/catalogue-quality/service'
import {
  CatalogueQualityHandlersLayer,
  CatalogueQualityToolkit,
} from '@/mcp/catalogue-quality/toolkit'
import { CommandAuthority, makeOAuthCommandAuthority } from '@/mcp/command-authority'
import { ContentBrowseHandlersLive, ContentBrowseToolkit } from '@/mcp/content-browse/toolkit'
import { PublicResearchServiceLayer } from '@/mcp/content-read/research-service'
import {
  PublicResearchHandlersLayer,
  PublicResearchToolkit,
} from '@/mcp/content-read/research-toolkit'
import { ContentReadServiceLayer } from '@/mcp/content-read/service'
import {
  PublicThreadHandlersLayer,
  PublicThreadServiceLayer,
  PublicThreadToolkit,
} from '@/mcp/content-read/thread'
import { ContentReadHandlersLayer, ContentReadToolkit } from '@/mcp/content-read/toolkit'
import { EditorialToolError, McpToolError } from '@/mcp/contracts'
import {
  CreatorAuthoringHandlersLive,
  CreatorAuthoringToolkit,
  CreatorLifecycleHandlersLive,
  CreatorLifecycleToolkit,
  PublishingToolkit,
  PublishingToolHandlersLayer,
} from '@/mcp/creator/toolkit'
import { DraftArtworkHandlersLive, DraftArtworkToolkit } from '@/mcp/draft-artwork/toolkit'
import { DraftMusicReferencesServiceLayer } from '@/mcp/draft-music-references/service'
import {
  DraftMusicReferencesToolkit,
  DraftMusicReferencesToolHandlersLayer,
} from '@/mcp/draft-music-references/toolkit'
import {
  DraftPostViewerHandlersLive,
  DraftPostViewersToolkit,
} from '@/mcp/draft-post-viewers/toolkit'
import { EditorialDraftServiceLayer } from '@/mcp/drafts'
import { EditorialActor, EditorialMcpConfig, EditorialReadServiceLayer } from '@/mcp/editorial'
import {
  EditorialAuthoringHandlersLive,
  EditorialAuthoringToolkit,
} from '@/mcp/editorial-authoring/toolkit'
import { EditorialMusicServiceLayer } from '@/mcp/editorial-music/service'
import {
  EditorialMusicToolkit,
  EditorialMusicToolHandlersLayer,
} from '@/mcp/editorial-music/toolkit'
import { EditorialResearchServiceLayer } from '@/mcp/editorial-research/service'
import {
  EditorialResearchHandlersLayer,
  EditorialResearchToolkit,
} from '@/mcp/editorial-research/toolkit'
import { FavoritesMcpServiceLayer } from '@/mcp/favorites/service'
import { FavoritesToolkit, FavoritesToolHandlersLayer } from '@/mcp/favorites/toolkit'
import { FeaturedMcpServiceLayer } from '@/mcp/featured/service'
import { FeaturedToolkit, FeaturedToolHandlersLayer } from '@/mcp/featured/toolkit'
import {
  LinkEditHandlersLayer,
  MusicLinkAttachmentToolkit,
  MusicLinkLifecycleToolkit,
} from '@/mcp/link-edit/toolkit'
import { LinkHealthUnavailable } from '@/mcp/link-read/health'
import { LinkReadServiceLayer } from '@/mcp/link-read/service'
import { StoredLinkReadHandlersLayer, StoredLinkReadToolkit } from '@/mcp/link-read/toolkit'
import {
  ListeningCommandToolkit,
  ListeningCommandToolHandlersLayer,
} from '@/mcp/listening/command-tools'
import { ListeningCommandServiceLive } from '@/mcp/listening/commands'
import { ListeningReadServiceLive } from '@/mcp/listening/reads'
import { ListeningToolkit, ListeningToolHandlersLayer } from '@/mcp/listening/tools'
import { MixEditHandlersLive, MixEditToolkit } from '@/mcp/mix-edit/toolkit'
import { MixUploadHandlersLive, MixUploadToolkit } from '@/mcp/mix-upload/toolkit'
import { EditorialMcpSettings } from '@/mcp/model'
import { MusicFactsServiceLive } from '@/mcp/music-credits/service'
import { MusicFactsHandlersLayer, MusicFactsToolkit } from '@/mcp/music-credits/toolkit'
import { MusicEditApplyHandlersLayer, MusicEditApplyToolkit } from '@/mcp/music-edit/apply'
import {
  MusicEditPreviewHandlers,
  MusicEditPreviewLive,
  MusicEditPreviewToolkit,
} from '@/mcp/music-edit/preview'
import { MusicImportLiveGrant } from '@/mcp/music-import/execution-authority'
import {
  MusicImportHandlersLive,
  MusicImportToolkit,
  MusicManualCreateHandlersLive,
  MusicManualCreateToolkit,
} from '@/mcp/music-import/toolkit'
import { AppleLookupHandlers, AppleLookupToolkit } from '@/mcp/music-read/apple'
import { MusicReadServiceLayer } from '@/mcp/music-read/service'
import { MusicReadHandlersLayer, MusicReadToolkit } from '@/mcp/music-read/toolkit'
import { NewsletterMcpServiceLayer } from '@/mcp/newsletter/service'
import { NewsletterToolkit, NewsletterToolHandlersLayer } from '@/mcp/newsletter/toolkit'
import { McpArtworkStoreLayer } from '@/mcp/operations/staged-store'
import { PeopleReadServiceLayer } from '@/mcp/people-read/service'
import { PeopleReadHandlersLive, PeopleReadToolkit } from '@/mcp/people-read/toolkit'
import { PlaylistEditHandlersLayer, PlaylistEditToolkit } from '@/mcp/playlist-edit/toolkit'
import { PlaylistReadServiceLayer } from '@/mcp/playlist-read/service'
import { PlaylistReadHandlersLayer, PlaylistReadToolkit } from '@/mcp/playlist-read/toolkit'
import { ProfileMcpServiceLayer } from '@/mcp/profile/service'
import { ProfileToolkit, ProfileToolHandlersLayer } from '@/mcp/profile/toolkit'
import { QrMcpServiceLayer } from '@/mcp/qr/service'
import { QrToolkit, QrToolHandlersLayer } from '@/mcp/qr/toolkit'
import { MusicRecommendationServiceLayer } from '@/mcp/recommendations/service'
import {
  MusicRecommendationHandlersLayer,
  MusicRecommendationToolkit,
} from '@/mcp/recommendations/toolkit'
import { ReleaseEditHandlersLive, ReleaseEditToolkit } from '@/mcp/release-edit/toolkit'
import {
  ReminderCommandToolkit,
  ReminderCommandToolHandlersLayer,
} from '@/mcp/reminders/command-toolkit'
import { ReminderReadServiceLayer } from '@/mcp/reminders/reads'
import { ReminderToolkit, ReminderToolHandlersLayer } from '@/mcp/reminders/toolkit'
import {
  composeMcpToolkits,
  EditorialToolkit,
  EditorialToolHandlersLayer,
  makeMcpLayer,
} from '@/mcp/server'
import { UploadsMcpServiceLayer } from '@/mcp/uploads/service'
import { UploadsToolkit, UploadsToolHandlersLayer } from '@/mcp/uploads/toolkit'
import { makeMcpWireResponse, MAX_MCP_RESPONSE_BYTES, McpWireResponse } from '@/mcp/wire-response'
import { ConfigService } from '@/services/config.service'
import { CreatorPostCommandsLayer } from '@/services/creator-command/post-command'
import { EditorialOAuth, EditorialOAuthUnavailable } from '@/services/editorial-oauth.service'

const BearerHeader = Schema.String.check(
  Schema.isMaxLength(1100),
  Schema.isPattern(/^Bearer [A-Za-z0-9._~+/-]+=*$/i),
)

const McpCredential = Schema.TaggedUnion({
  Missing: {},
  Malformed: {},
  Bearer: { token: Schema.Redacted(Schema.NonEmptyString) },
})

const parseCredential = (authorization: string | undefined) =>
  Match.value(authorization).pipe(
    Match.when(undefined, () => McpCredential.cases.Missing.make({})),
    Match.orElse((header) =>
      Option.match(Schema.decodeUnknownOption(BearerHeader)(header), {
        onNone: () => McpCredential.cases.Malformed.make({}),
        onSome: (value) =>
          McpCredential.cases.Bearer.make({ token: Redacted.make(value.slice(7)) }),
      }),
    ),
  )

const noStore = (response: HttpServerResponse.HttpServerResponse) =>
  HttpServerResponse.setHeader(response, 'cache-control', 'private, no-store')

const boundMcpBody = Effect.fn('EditorialMcp.boundBody')(function* <E>(
  stream: Stream.Stream<Uint8Array, E>,
  maximum: number,
) {
  let size = 0
  const chunks: Array<Uint8Array> = []
  yield* Stream.runForEachWhile(stream, (chunk) =>
    Effect.sync(() => {
      size += chunk.byteLength

      if (size > maximum) return false
      chunks.push(chunk)

      return true
    }),
  )

  if (size > maximum) return Option.none()
  const body = new Uint8Array(size)
  let offset = 0

  for (const chunk of chunks) {
    body.set(chunk, offset)
    offset += chunk.byteLength
  }

  return Option.some(body)
})

const MAX_MCP_JSON_BYTES = MAX_MCP_RESPONSE_BYTES

const MAX_MCP_TOOL_LIST_BYTES = 1024 * 1024

const ToolListRequest = Schema.Struct({
  method: Schema.Literal('tools/list'),
})

const ToolCallRequest = Schema.Struct({
  id: Schema.optionalKey(Schema.Unknown),
  method: Schema.Literal('tools/call'),
  params: Schema.Struct({ name: Schema.String }),
})

const ToolListing = Schema.StructWithRest(
  Schema.Struct({
    result: Schema.StructWithRest(
      Schema.Struct({
        tools: Schema.Array(
          Schema.StructWithRest(Schema.Struct({ name: Schema.String }), [
            Schema.Record(Schema.String, Schema.Unknown),
          ]),
        ),
      }),
      [Schema.Record(Schema.String, Schema.Unknown)],
    ),
  }),
  [Schema.Record(Schema.String, Schema.Unknown)],
)

export const makeMcpRoutes = <Tools extends Record<string, Tool.Any>, ROut, E, RIn>(
  toolkit: Toolkit.Toolkit<Tools>,
  handlers: Layer.Layer<ROut, E, RIn>,
) =>
  Layer.unwrap(
    Effect.gen(function* () {
      const config = yield* ConfigService
      const settings = config.mcp

      if (!settings)
        return config.mcpConfigurationError
          ? HttpRouter.add(
              '*',
              '/mcp',
              HttpServerResponse.empty({
                status: 503,
                headers: { 'cache-control': 'private, no-store' },
              }),
            )
          : Layer.empty

      const oauth = yield* EditorialOAuth
      const auth = yield* Auth
      const db = yield* Database
      const origin = new URL(settings.resourceUrl).origin
      const origins = [origin, new URL(config.urls.frontend).origin]
      const resourceMetadata = `${origin}/.well-known/oauth-protected-resource/mcp`
      const challenge = `Bearer resource_metadata="${resourceMetadata}", scope="posts:read"`

      const unauthorized = Effect.succeed(
        HttpServerResponse.empty({
          status: 401,
          headers: { 'www-authenticate': challenge, 'cache-control': 'private, no-store' },
        }),
      )

      const admission = HttpRouter.middleware(
        (httpEffect) =>
          Effect.gen(function* () {
            const request = yield* HttpServerRequest.HttpServerRequest
            const path = new URL(request.url, origin).pathname

            if (path !== '/mcp') return yield* httpEffect

            if (request.headers.origin && !origins.includes(request.headers.origin))
              return noStore(HttpServerResponse.empty({ status: 403 }))

            return yield* Match.value(parseCredential(request.headers.authorization)).pipe(
              Match.tag('Missing', () => unauthorized),
              Match.tag('Malformed', () => unauthorized),
              Match.tag('Bearer', ({ token }) =>
                oauth.verify(token).pipe(
                  Effect.matchEffect({
                    onFailure: (failure) =>
                      Match.value(failure).pipe(
                        Match.tag('EditorialOAuthInvalidToken', () => unauthorized),
                        Match.tag('EditorialOAuthUnavailable', () =>
                          Effect.succeed(noStore(HttpServerResponse.empty({ status: 503 }))),
                        ),
                        Match.exhaustive,
                      ),
                    onSuccess: (principal) =>
                      Effect.gen(function* () {
                        const authority = yield* makeOAuthCommandAuthority(token, principal).pipe(
                          Effect.provideService(Database, db),
                          Effect.provideService(EditorialOAuth, oauth),
                          Effect.provideService(ConfigService, config),
                          Effect.result,
                        )

                        if (Predicate.isTagged(authority, 'Failure'))
                          return noStore(HttpServerResponse.empty({ status: 503 }))

                        let maximumRequestBytes = 16 * 1024

                        if (principal.scopes.includes('playlists:write'))
                          maximumRequestBytes = 128 * 1024

                        if (
                          principal.scopes.includes('drafts:write') ||
                          principal.scopes.includes('creator:write') ||
                          principal.scopes.includes('listening:write') ||
                          principal.scopes.includes('catalogue:write')
                        )
                          maximumRequestBytes = MAX_MCP_JSON_BYTES

                        const bounded =
                          request.method === 'POST'
                            ? yield* boundMcpBody(request.stream, maximumRequestBytes)
                            : Option.some(new Uint8Array())

                        if (Option.isNone(bounded))
                          return noStore(HttpServerResponse.empty({ status: 413 }))

                        const visible = new Set(
                          Object.values(toolkit.tools)
                            .filter((tool) => {
                              const permission = Context.getOption(tool.annotations, McpPermission)

                              return (
                                Option.isSome(permission) &&
                                permission.value.scopes.every((scope) =>
                                  principal.scopes.includes(scope),
                                )
                              )
                            })
                            .map((tool) => tool.name),
                        )

                        const requestText = new TextDecoder().decode(bounded.value)

                        const isToolList = Option.isSome(
                          Schema.decodeUnknownOption(Schema.fromJsonString(ToolListRequest))(
                            requestText,
                          ),
                        )

                        const call = Schema.decodeUnknownOption(
                          Schema.fromJsonString(ToolCallRequest),
                        )(requestText)

                        const responseId = Option.flatMap(call, (value) =>
                          Schema.decodeUnknownOption(McpSchema.RequestId)(value.id),
                        )

                        // Complete commands emit one JSON result, with no notifications/progress.
                        // Invalid/id-less calls cannot obtain a usable precommit response budget.
                        const wire = Option.match(responseId, {
                          onNone: () => ({ successBytes: () => Number.POSITIVE_INFINITY }),
                          onSome: (id) => makeMcpWireResponse(id, 'json'),
                        })

                        // The installed transport executes id-less calls too. Admission must
                        // cover them, not merely fully formed JSON-RPC requests.
                        const response =
                          Option.isSome(call) &&
                          Object.values(toolkit.tools).some(
                            (tool) => tool.name === call.value.params.name,
                          ) &&
                          !visible.has(call.value.params.name)
                            ? yield* HttpServerResponse.json({
                                jsonrpc: '2.0',
                                id: Schema.decodeUnknownOption(McpSchema.RequestId)(
                                  call.value.id,
                                ).pipe(Option.getOrNull),
                                result: {
                                  isError: true,
                                  content: [
                                    {
                                      type: 'text',
                                      text: JSON.stringify(
                                        new EditorialToolError({
                                          code: 'access_denied',
                                          message: 'MCP access denied.',
                                        }),
                                      ),
                                    },
                                  ],
                                },
                              }).pipe(Effect.map(noStore), Effect.orDie)
                            : yield* httpEffect.pipe(
                                Effect.provideService(EditorialActor, principal),
                                Effect.provideService(CommandAuthority, authority.success),
                                Effect.provideService(MusicImportLiveGrant, {
                                  reverify: (resource) =>
                                    resource !== settings.resourceUrl
                                      ? Effect.fail(
                                          new McpToolError({
                                            code: 'access_denied',
                                            message: 'Import audience mismatch.',
                                          }),
                                        )
                                      : oauth.verify(token).pipe(
                                          Effect.mapError(
                                            (error) =>
                                              new McpToolError({
                                                code: Predicate.isTagged(
                                                  error,
                                                  'EditorialOAuthInvalidToken',
                                                )
                                                  ? 'access_denied'
                                                  : 'unavailable',
                                                message: 'Live import authorization unavailable.',
                                              }),
                                          ),
                                        ),
                                }),
                                Effect.provideService(McpWireResponse, wire),
                                Effect.provideService(
                                  HttpServerRequest.HttpServerRequest,
                                  request.method === 'POST'
                                    ? HttpServerRequest.fromWeb(
                                        new Request(new URL(request.url, origin), {
                                          method: request.method,
                                          headers: request.headers,
                                          body: bounded.value,
                                        }),
                                      )
                                    : request,
                                ),
                                Effect.map(noStore),
                              )

                        // Buffer only the bounded response; never truncate a private body.
                        const web = HttpServerResponse.toWeb(response)
                        const responseBody = web.body

                        if (!responseBody) return response

                        const body = yield* boundMcpBody(
                          Stream.fromReadableStream({
                            evaluate: () => responseBody,
                            onError: () => new EditorialOAuthUnavailable(),
                          }),
                          isToolList ? MAX_MCP_TOOL_LIST_BYTES : MAX_MCP_JSON_BYTES,
                        )

                        if (Option.isNone(body))
                          return noStore(
                            HttpServerResponse.text(
                              'MCP response exceeds the supported byte limit.',
                              { status: 413 },
                            ),
                          )

                        const authorization = yield* oauth.verify(token).pipe(Effect.result)

                        if (Predicate.isTagged(authorization, 'Failure'))
                          return Predicate.isTagged(
                            authorization.failure,
                            'EditorialOAuthInvalidToken',
                          )
                            ? yield* unauthorized.pipe(
                                Effect.map(
                                  HttpServerResponse.setHeader(
                                    'www-authenticate',
                                    `${challenge}, error="invalid_token"`,
                                  ),
                                ),
                              )
                            : noStore(HttpServerResponse.empty({ status: 503 }))

                        const text = new TextDecoder().decode(body.value)

                        const filterListing = (json: string) => {
                          const listing = Schema.decodeUnknownOption(
                            Schema.fromJsonString(ToolListing),
                          )(json)

                          return Option.isSome(listing)
                            ? JSON.stringify({
                                ...listing.value,
                                result: {
                                  ...listing.value.result,
                                  tools: listing.value.result.tools.filter((tool) =>
                                    visible.has(tool.name),
                                  ),
                                },
                              })
                            : json
                        }

                        const filtered = response.headers['content-type']?.includes(
                          'text/event-stream',
                        )
                          ? text
                              .split('\n')
                              .map((line) =>
                                line.startsWith('data:')
                                  ? `data: ${filterListing(line.slice(5).trimStart())}`
                                  : line,
                              )
                              .join('\n')
                          : filterListing(text)

                        return noStore(
                          HttpServerResponse.text(filtered, {
                            status: response.status,
                            headers: response.headers,
                            contentType: response.headers['content-type'],
                          }),
                        )
                      }),
                  }),
                ),
              ),
              Match.exhaustive,
            )
          }),
        { global: true },
      )

      const protectedMetadata = () =>
        Effect.gen(function* () {
          const readResource = () =>
            Effect.tryPromise({
              try: () =>
                db
                  .select({
                    disabled: oauthResource.disabled,
                    allowedScopes: oauthResource.allowedScopes,
                  })
                  .from(oauthResource)
                  .where(eq(oauthResource.identifier, settings.resourceUrl))
                  .limit(1),
              catch: () => new EditorialOAuthUnavailable(),
            })

          let [resource] = yield* readResource()

          // Only initialize Better Auth (which seeds the resource row) when no policy row exists yet.
          if (resource === undefined) {
            yield* Effect.tryPromise({
              try: () => auth.$context,
              catch: () => new EditorialOAuthUnavailable(),
            })
            ;[resource] = yield* readResource()
          }

          const policy = yield* Schema.decodeUnknownEffect(
            Schema.Struct({
              disabled: Schema.NullOr(Schema.Boolean),
              allowedScopes: Schema.NullOr(Schema.fromJsonString(Schema.Array(McpScope))),
            }),
          )(resource).pipe(Effect.mapError(() => new EditorialOAuthUnavailable()))

          if (policy.disabled) return yield* Effect.fail(new EditorialOAuthUnavailable())

          return yield* HttpServerResponse.json({
            resource: settings.resourceUrl,
            authorization_servers: [settings.issuer],
            scopes_supported: [
              ...new Set(
                Object.values(toolkit.tools).flatMap((tool) =>
                  Context.getOption(tool.annotations, McpPermission).pipe(
                    Option.map((permission) => permission.scopes),
                    Option.getOrElse(() => []),
                  ),
                ),
              ),
            ]
              .filter(
                (scope) => policy.allowedScopes === null || policy.allowedScopes.includes(scope),
              )
              .sort(),
            bearer_methods_supported: ['header'],
          }).pipe(Effect.orDie)
        }).pipe(
          Effect.catchTag('EditorialOAuthUnavailable', () =>
            Effect.succeed(HttpServerResponse.empty({ status: 503 })),
          ),
          Effect.map(noStore),
        )

      const authorizationMetadata = () =>
        Effect.tryPromise({
          try: () =>
            oauthProviderAuthServerMetadata(auth)(
              new Request(`${origin}/.well-known/oauth-authorization-server/auth`),
            ),
          catch: () => new EditorialOAuthUnavailable(),
        }).pipe(
          Effect.map(HttpServerResponse.fromWeb),
          Effect.catch(() => Effect.succeed(HttpServerResponse.empty({ status: 503 }))),
          Effect.map(noStore),
        )

      const endpoint = yield* Schema.decodeUnknownEffect(EditorialMcpSettings)({
        readScope: 'posts:read',
        environment: settings.resourceUrl.includes('.localhost/') ? 'local' : config.app.stage,
        resourceUrl: settings.resourceUrl,
        frontendUrl: config.urls.frontend,
      }).pipe(Effect.mapError(() => new EditorialOAuthUnavailable()))

      const endpointConfig = Layer.succeed(EditorialMcpConfig, endpoint)

      return Layer.mergeAll(
        admission,
        HttpRouter.add('GET', '/.well-known/oauth-protected-resource', protectedMetadata),
        HttpRouter.add('GET', '/.well-known/oauth-protected-resource/mcp', protectedMetadata),
        HttpRouter.add('GET', '/.well-known/oauth-authorization-server', authorizationMetadata),
        HttpRouter.add(
          'GET',
          '/.well-known/oauth-authorization-server/auth',
          authorizationMetadata,
        ),
        makeMcpLayer(origins, toolkit).pipe(
          Layer.provide(handlers),
          Layer.provide(EditorialToolHandlersLayer),
          Layer.provide(EditorialDraftServiceLayer),
          Layer.provide(EditorialReadServiceLayer),
          Layer.provide(McpAuthorizationLive),
          Layer.provide(endpointConfig),
        ),
      )
    }),
  )

export const EditorialMcpToolkit = composeMcpToolkits(
  EditorialToolkit,
  EditorialMusicToolkit,
  EditorialAuthoringToolkit,
  DraftMusicReferencesToolkit,
  DraftPostViewersToolkit,
  PublishingToolkit,
  CreatorLifecycleToolkit,
  CreatorAuthoringToolkit,
  ReleaseEditToolkit,
  DraftArtworkToolkit,
  MixEditToolkit,
  MixUploadToolkit,
  ContentReadToolkit,
  ContentBrowseToolkit,
  PublicResearchToolkit,
  PeopleReadToolkit,
  PublicThreadToolkit,
  EditorialResearchToolkit,
  ListeningToolkit,
  ListeningCommandToolkit,
  FavoritesToolkit,
  ProfileToolkit,
  FeaturedToolkit,
  UploadsToolkit,
  QrToolkit,
  ReminderToolkit,
  ReminderCommandToolkit,
  AdminReadToolkit,
  NewsletterToolkit,
  CatalogueQualityToolkit,
  CatalogueDeleteToolkit,
  MusicImportToolkit,
  MusicManualCreateToolkit,
  MusicLinkAttachmentToolkit,
  MusicLinkLifecycleToolkit,
  StoredLinkReadToolkit,
  MusicFactsToolkit,
  MusicEditApplyToolkit,
  MusicEditPreviewToolkit,
  MusicReadToolkit,
  AppleLookupToolkit,
  PlaylistReadToolkit,
  PlaylistEditToolkit,
  MusicRecommendationToolkit,
)

export const EditorialMcpRoutesLive = makeMcpRoutes(
  EditorialMcpToolkit,
  Layer.mergeAll(
    EditorialMusicToolHandlersLayer.pipe(Layer.provide(EditorialMusicServiceLayer)),
    EditorialAuthoringHandlersLive,
    DraftMusicReferencesToolHandlersLayer.pipe(Layer.provide(DraftMusicReferencesServiceLayer)),
    DraftPostViewerHandlersLive,
    DraftArtworkHandlersLive,
    MixEditHandlersLive,
    MixUploadHandlersLive,
    PublishingToolHandlersLayer.pipe(
      Layer.provide(CreatorPostCommandsLayer),
      Layer.provide(McpAuthorizationLive),
    ),
    CreatorLifecycleHandlersLive,
    CreatorAuthoringHandlersLive,
    ReleaseEditHandlersLive,
    ContentReadHandlersLayer.pipe(Layer.provide(ContentReadServiceLayer)),
    ContentBrowseHandlersLive,
    PublicResearchHandlersLayer.pipe(Layer.provide(PublicResearchServiceLayer)),
    PeopleReadHandlersLive.pipe(Layer.provide(PeopleReadServiceLayer)),
    PublicThreadHandlersLayer.pipe(Layer.provide(PublicThreadServiceLayer)),
    EditorialResearchHandlersLayer.pipe(Layer.provide(EditorialResearchServiceLayer)),
    ListeningToolHandlersLayer.pipe(Layer.provide(ListeningReadServiceLive)),
    ListeningCommandToolHandlersLayer.pipe(Layer.provide(ListeningCommandServiceLive)),
    FavoritesToolHandlersLayer.pipe(
      Layer.provide(FavoritesMcpServiceLayer),
      Layer.provide(McpAuthorizationLive),
    ),
    ProfileToolHandlersLayer.pipe(Layer.provide(ProfileMcpServiceLayer)),
    FeaturedToolHandlersLayer.pipe(Layer.provide(FeaturedMcpServiceLayer)),
    UploadsToolHandlersLayer.pipe(Layer.provide(UploadsMcpServiceLayer)),
    QrToolHandlersLayer.pipe(Layer.provide(QrMcpServiceLayer)),
    ReminderToolHandlersLayer.pipe(Layer.provide(ReminderReadServiceLayer)),
    ReminderCommandToolHandlersLayer,
    LinkEditHandlersLayer,
    MusicManualCreateHandlersLive,
    StoredLinkReadHandlersLayer.pipe(
      Layer.provide(LinkReadServiceLayer),
      Layer.provide(MusicReadServiceLayer),
      Layer.provide(LinkHealthUnavailable),
    ),
    CatalogueQualityHandlersLayer.pipe(Layer.provide(CatalogueQualityServiceLayer)),
    CatalogueDeleteHandlersLayer,
    MusicFactsHandlersLayer.pipe(
      Layer.provide(MusicFactsServiceLive),
      Layer.provide(McpAuthorizationLive),
    ),
    MusicEditPreviewHandlers.pipe(Layer.provide(MusicEditPreviewLive)),
    MusicEditApplyHandlersLayer,
    MusicReadHandlersLayer.pipe(Layer.provide(MusicReadServiceLayer)),
    AppleLookupHandlers,
    PlaylistReadHandlersLayer.pipe(Layer.provide(PlaylistReadServiceLayer)),
    PlaylistEditHandlersLayer,
    MusicRecommendationHandlersLayer.pipe(Layer.provide(MusicRecommendationServiceLayer)),
    AdminReadToolHandlersLayer.pipe(Layer.provide(AdminReadServiceLayer)),
    NewsletterToolHandlersLayer.pipe(Layer.provide(NewsletterMcpServiceLayer)),
    MusicImportHandlersLive.pipe(
      Layer.provide(Layer.unwrap(Effect.map(Database, (db) => McpArtworkStoreLayer(db.$client)))),
    ),
  ),
)

export function privateEditorialResponse(request: Request, response: Response): Response {
  const path = new URL(request.url).pathname

  if (
    path !== '/mcp' &&
    !path.startsWith('/api/user/mcp-connections') &&
    !path.startsWith('/auth/oauth2/')
  )
    return response

  const headers = new Headers(response.headers)
  headers.set('cache-control', 'private, no-store')

  return new Response(response.body, { status: response.status, headers })
}
