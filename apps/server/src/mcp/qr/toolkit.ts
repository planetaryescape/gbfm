import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import { GenerateMixQrPdfResult, GenerateQrPdfInput, GenerateShowQrPdfResult } from './contracts'
import { QrMcpService } from './service'

export const QrToolkit = Toolkit.make(
  Tool.make('generate_mix_qr_pdf', {
    description:
      'Generate or reuse the cached QR PDF for one published GBFM mix by slug. Requires content:read. Returns only the canonical public HTTPS PDF URL and cached flag; never returns internal worker addresses, credentials, signed URLs or query secrets. Missing, draft or non-mix slugs return not_found. May create a cached PDF object; does not publish or edit content. Safe to retry.',
    parameters: GenerateQrPdfInput,
    success: GenerateMixQrPdfResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('generate_owned_mix_qr_pdf', {
    description:
      'Generate or reuse the cached QR PDF for one of your own unpublished draft GBFM mixes by slug. Requires creator:read and separately consented content:publish, checked before any lookup or generation, plus current creator ownership (admins retain existing visibility rules). WARNING: the cached QR PDF is PUBLIC and exposes the draft’s slug, title and creator names; it does NOT publish the mix or make its audio, body or publication state public. Public PDF cache objects are permanent in shared storage and expire only through the existing cache cleanup lifecycle. Returns only the canonical public HTTPS PDF URL and cached flag; never returns credentials, signed URLs, query secrets or internal worker addresses. Published mixes use generate_mix_qr_pdf; missing or another creator’s draft returns not_found. Safe to retry.',
    parameters: GenerateQrPdfInput,
    success: GenerateMixQrPdfResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read', 'content:publish'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('generate_show_qr_pdf', {
    description:
      'Generate or reuse the cached QR PDF for one published GBFM show by slug. Requires content:read. Returns only the canonical public HTTPS PDF URL and cached flag; never returns credentials, signed URLs, query secrets or internal worker addresses. Missing or draft shows return not_found. May create a cached PDF object; does not publish or edit content. Safe to retry.',
    parameters: GenerateQrPdfInput,
    success: GenerateShowQrPdfResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const QrToolHandlersLayer = QrToolkit.toLayer(
  Effect.map(QrMcpService, (service) => ({
    generate_mix_qr_pdf: service.generateMixQrPdf,
    generate_owned_mix_qr_pdf: service.generateOwnedMixQrPdf,
    generate_show_qr_pdf: service.generateShowQrPdf,
  })),
)
