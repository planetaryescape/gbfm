import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { EditorialToolError } from '../contracts'
import {
  GetPublicProfileDetailsResult,
  ListPublicDjsResult,
  PeoplePageInput,
  PublicProfileDetailsInput,
  SearchCreatorsInput,
  SearchCreatorsResult,
} from './contracts'
import { PeopleReadService } from './service'

export const PeopleReadToolkit = Toolkit.make(
  Tool.make('list_public_djs', {
    description:
      'List public GBFM DJ directory entries with bounded pagination. Includes active unbanned user DJs with published mix contributions and published artist-DJ profiles; excludes banned users, draft-only user entries, unpublished or non-DJ artists and duplicate user/artist slug identities. Ordered mixCount descending then display name, kind and ID. Default 20, maximum 50, offset 0 to 10000; advance offset by limit while hasMore is true. Public metadata only, no emails, roles, bans, social links or content bodies. Requires content:read. Read-only and safe to retry.',
    parameters: PeoplePageInput,
    success: ListPublicDjsResult,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('search_creators', {
    description:
      'Search active, unbanned GBFM accounts by display name or username for authenticated co-author selection. Case-insensitive literal substring match: percent and underscore are ordinary characters, not wildcards. Requires creator:read. Returns only userId, displayName, username and public image; never email, password, session, token, role, banned or ban metadata. Ordered display name, username and userId; default 20, maximum 50, offset 0 to 10000. Query is 1 to 100 characters and cannot be blank. Read-only and safe to retry.',
    parameters: SearchCreatorsInput,
    success: SearchCreatorsResult,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['creator:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_public_profile_details', {
    description:
      'Read a curated public GBFM profile by username, preserving user-first lookup and published artist-DJ fallback. Includes public identity, image, bio, the first 50 valid ordered social links and bounded public mixes, shows, editorials and micro posts. Drafts, private show links, emails, roles, bans and bodies are never returned; banned or missing profiles return not_found. Each content list is independently limited and offset with oldest-first then ID order; default 10 per list, maximum 25, offset 0 to 10000. pagination.hasMore.socialLinks reports whether more than 50 social links exist; the other hasMore keys cover their content lists. No playback, provider requests or writes. Requires content:read. Read-only and safe to retry.',
    parameters: PublicProfileDetailsInput,
    success: GetPublicProfileDetailsResult,
    failure: EditorialToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['content:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const PeopleReadHandlersLive = PeopleReadToolkit.toLayer(
  Effect.gen(function* () {
    const reads = yield* PeopleReadService

    return {
      list_public_djs: reads.listPublicDjs,
      search_creators: reads.searchCreators,
      get_public_profile_details: reads.getPublicProfileDetails,
    }
  }),
)
