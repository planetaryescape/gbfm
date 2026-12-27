import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  MyEmailPreferencesResult,
  MyProfileResult,
  MySocialLinksResult,
  ReplaceMySocialLinksInput,
  UpdateMyEmailPreferencesInput,
  UpdateMyProfileInput,
} from './contracts'
import { ProfileMcpService } from './service'

export const ProfileToolkit = Toolkit.make(
  Tool.make('get_my_profile', {
    description:
      'Read your own current GBFM account profile and ordered social links. Requires profile:read. Returns your email and verification state only to you, never passwords, sessions, tokens, roles or another account. Read only and safe to retry.',
    parameters: Tool.EmptyParams,
    success: MyProfileResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['profile:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_my_profile', {
    description:
      'Update supplied username, bio or image URL on your own GBFM account profile. Requires profile:write. Omitted fields stay unchanged; at least one field is required. Never changes email, password, roles, bans or another account. Private uploaded image URLs are checked for current ownership and copied to a permanent public asset; public copies are not revoked by later edits. Desired-state retries reapply the same values; a failed media copy returns unavailable and may be retried with identical input to repair it.',
    parameters: UpdateMyProfileInput,
    success: MyProfileResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['profile:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_my_social_links', {
    description:
      'Read your own ordered GBFM social links only. Requires profile:read. No other account data. Read only and safe to retry.',
    parameters: Tool.EmptyParams,
    success: MySocialLinksResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['profile:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('replace_my_social_links', {
    description:
      'Replace all ordered social links on your own GBFM profile from the supplied complete list. Requires profile:write. Supports bandcamp, substack, soundcloud, instagram, twitter and tiktok with HTTP(S) URLs and unique non-negative positions; an empty list clears all links. Replaces prior links; never touches another account or other profile fields. Exact retries are safe desired-state replacements.',
    parameters: ReplaceMySocialLinksInput,
    success: MySocialLinksResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['profile:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('get_my_email_preferences', {
    description:
      'Read your own GBFM email notification preferences: mix release, promotional, system and global unsubscribe flags, with timestamps. Requires profile:read. Never returns unsubscribe tokens, account identifiers or other accounts. Read only and safe to retry.',
    parameters: Tool.EmptyParams,
    success: MyEmailPreferencesResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['profile:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('update_my_email_preferences', {
    description:
      'Update supplied email notification preference flags on your own GBFM account. Requires profile:write. Omitted flags stay unchanged; at least one flag is required. Changes only stored preferences; does not send email, change your email address, verify email or update another account. Exact retries are safe desired-state replacements.',
    parameters: UpdateMyEmailPreferencesInput,
    success: MyEmailPreferencesResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['profile:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const ProfileToolHandlersLayer = ProfileToolkit.toLayer(
  Effect.map(ProfileMcpService, (service) => ({
    get_my_profile: service.getMyProfile,
    update_my_profile: service.updateMyProfile,
    get_my_social_links: service.getMySocialLinks,
    replace_my_social_links: service.replaceMySocialLinks,
    get_my_email_preferences: service.getMyEmailPreferences,
    update_my_email_preferences: service.updateMyEmailPreferences,
  })),
)
