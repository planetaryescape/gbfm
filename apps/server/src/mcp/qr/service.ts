import type { McpScope } from '@gbfm/core/editorial-mcp'
import { Context, Effect, Layer, Match, Schema } from 'effect'

import type { DatabaseError, NotFoundError } from '@/errors'
import { AudioService } from '@/services/audio.service'
import { QRCodeService } from '@/services/qrcode.service'
import { ShowService } from '@/services/show.service'

import { McpAuthorization, McpAuthorizationLive } from '../authorization'
import { EndpointIdentity, McpToolError } from '../contracts'
import { EditorialMcpConfig } from '../editorial'
import { GenerateMixQrPdfResult, GenerateQrPdfInput, GenerateShowQrPdfResult } from './contracts'

const publicScope: McpScope = 'content:read'

const ownedScopes: ReadonlyArray<McpScope> = ['creator:read', 'content:publish']

const unavailable = (message = 'QR PDF generation unavailable.') =>
  new McpToolError({ code: 'unavailable', message })

const denied = () => new McpToolError({ code: 'access_denied', message: 'QR PDF access denied.' })

const notFound = () => new McpToolError({ code: 'not_found', message: 'QR target not found.' })

const invalidTarget = (message = 'Invalid QR target.') =>
  new McpToolError({ code: 'invalid_input', message })

const mixCreators = (mix: {
  readonly artists?: ReadonlyArray<{ readonly name: string }>
  readonly creators?: ReadonlyArray<{ readonly name: string }>
}) => (mix.artists?.length ? mix.artists : (mix.creators ?? [])).map(({ name }) => ({ name }))

const make = Effect.gen(function* () {
  const authorization = yield* McpAuthorization
  const audio = yield* AudioService
  const shows = yield* ShowService
  const qr = yield* QRCodeService
  const config = yield* EditorialMcpConfig

  const endpoint = yield* Schema.decodeUnknownEffect(EndpointIdentity)(config).pipe(
    Effect.mapError(() => unavailable()),
  )

  const authorize = (scopes: ReadonlyArray<McpScope>) =>
    authorization
      .requireScopes(scopes)
      .pipe(
        Effect.mapError((error) =>
          error.code === 'access_denied'
            ? denied()
            : unavailable('QR PDF authorization unavailable.'),
        ),
      )

  const decodeInput = (raw: typeof GenerateQrPdfInput.Type) =>
    Schema.decodeUnknownEffect(GenerateQrPdfInput, { onExcessProperty: 'error' })(raw).pipe(
      Effect.mapError(() => invalidTarget()),
    )

  const mapTargetError = (error: DatabaseError | NotFoundError) =>
    Match.value(error).pipe(
      Match.tag('NotFoundError', () => notFound()),
      Match.tag('DatabaseError', () => unavailable('QR target lookup unavailable.')),
      Match.exhaustive,
    )

  const decodeMixPdf = (slug: string, pdf: { url: string; cached: boolean }) =>
    Schema.decodeUnknownEffect(GenerateMixQrPdfResult)({
      endpoint,
      target: { kind: 'mix', slug },
      pdf,
    }).pipe(Effect.mapError(() => unavailable('QR PDF service returned an invalid result.')))

  const decodeShowPdf = (slug: string, pdf: { url: string; cached: boolean }) =>
    Schema.decodeUnknownEffect(GenerateShowQrPdfResult)({
      endpoint,
      target: { kind: 'show', slug },
      pdf,
    }).pipe(Effect.mapError(() => unavailable('QR PDF service returned an invalid result.')))

  const generateMixQrPdf = Effect.fn('QrMcp.generateMixQrPdf')(function* (
    raw: typeof GenerateQrPdfInput.Type,
  ) {
    yield* authorize([publicScope])
    const input = yield* decodeInput(raw)

    const mix = yield* audio.getBySlug('mix', input.slug).pipe(Effect.mapError(mapTargetError))

    const pdf = yield* qr
      .generateMixQRPdf({
        slug: mix.slug,
        title: mix.title,
        creators: mixCreators(mix),
      })
      .pipe(Effect.mapError(() => unavailable()))

    return yield* decodeMixPdf(mix.slug, pdf)
  })

  const generateOwnedMixQrPdf = Effect.fn('QrMcp.generateOwnedMixQrPdf')(function* (
    raw: typeof GenerateQrPdfInput.Type,
  ) {
    const actor = yield* authorize(ownedScopes)
    const input = yield* decodeInput(raw)

    const mix = yield* audio
      .getBySlug('mix', input.slug, { userId: actor.userId, userRole: actor.role })
      .pipe(Effect.mapError(mapTargetError))

    if (!mix.draft) return yield* invalidTarget('Only unpublished draft mixes are supported here.')

    const pdf = yield* qr
      .generateMixQRPdf({
        slug: mix.slug,
        title: mix.title,
        creators: mixCreators(mix),
      })
      .pipe(Effect.mapError(() => unavailable()))

    return yield* decodeMixPdf(mix.slug, pdf)
  })

  const generateShowQrPdf = Effect.fn('QrMcp.generateShowQrPdf')(function* (
    raw: typeof GenerateQrPdfInput.Type,
  ) {
    yield* authorize([publicScope])
    const input = yield* decodeInput(raw)

    const show = yield* shows.getBySlug(input.slug).pipe(Effect.mapError(mapTargetError))

    const pdf = yield* qr
      .generateShowQRPdf({
        slug: show.slug,
        title: show.title,
        hosts: (show.hosts ?? []).map(({ name }) => ({ name })),
      })
      .pipe(Effect.mapError(() => unavailable()))

    return yield* decodeShowPdf(show.slug, pdf)
  })

  return { generateMixQrPdf, generateOwnedMixQrPdf, generateShowQrPdf }
})

export class QrMcpService extends Context.Service<QrMcpService, Effect.Success<typeof make>>()(
  'gbfm/mcp/Qr',
) {}

export const QrMcpServiceLayer = Layer.effect(QrMcpService, make).pipe(
  Layer.provide(McpAuthorizationLive),
)
