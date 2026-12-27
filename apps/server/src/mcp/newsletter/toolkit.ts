import { Effect } from 'effect'
import { Tool, Toolkit } from 'effect/ai'

import { McpPermission } from '../authorization'
import { McpToolError } from '../contracts'
import {
  GetNewsletterSubscriberInput,
  NewsletterSubscriberResult,
  SubscribeToNewsletterInput,
  SubscribeToNewsletterResult,
  UnsubscribeFromNewsletterInput,
  UnsubscribeFromNewsletterResult,
} from './contracts'
import { NewsletterMcpService } from './service'

export const NewsletterToolkit = Toolkit.make(
  Tool.make('get_newsletter_subscriber', {
    description:
      'Look up newsletter status for exactly one email, trimmed and lowercased. Requires newsletter:read and a current admin. Returns that email, status and endpoint identity, never subscriber lists, account details or unsubscribe tokens. Suppression reflects locally recorded delivery failures, not a provider query.',
    parameters: GetNewsletterSubscriberInput,
    success: NewsletterSubscriberResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['newsletter:read'] })
    .annotate(Tool.Readonly, true)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('subscribe_to_newsletter', {
    description:
      'Add exactly one email to the newsletter after the person explicitly agreed to subscribe and the admin explicitly requested this action. Set consentConfirmed=true only for that consent. Requires newsletter:write and a current admin. Trims and lowercases email. Never reactivates an existing row, overrides opt-outs or locally recorded suppressions, edits preferences, or sends welcome/admin emails. Repeated calls do not update existing records. After uncertainty, inspect status before retrying; created describes this attempt, not a replay receipt.',
    parameters: SubscribeToNewsletterInput,
    success: SubscribeToNewsletterResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['newsletter:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, false)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
  Tool.make('unsubscribe_from_newsletter', {
    description:
      'Unsubscribe exactly one email from the newsletter. Requires newsletter:write and a current admin. Trims and lowercases email. Preserves the first unsubscribe timestamp, applies the linked account global email opt-out when present, and never reactivates, creates or lists subscribers, sends email or exposes unsubscribe tokens. Repeated and concurrent calls are idempotent; changed reports whether this attempt newly marked the subscriber row unsubscribed, while status reflects current observed state. After uncertainty inspect status before retrying.',
    parameters: UnsubscribeFromNewsletterInput,
    success: UnsubscribeFromNewsletterResult,
    failure: McpToolError,
    failureMode: 'return',
  })
    .annotate(McpPermission, { scopes: ['newsletter:write'] })
    .annotate(Tool.Readonly, false)
    .annotate(Tool.Destructive, true)
    .annotate(Tool.Idempotent, true)
    .annotate(Tool.OpenWorld, false)
    .annotate(Tool.Strict, true),
)

export const NewsletterToolHandlersLayer = NewsletterToolkit.toLayer(
  Effect.map(NewsletterMcpService, (service) => ({
    get_newsletter_subscriber: service.getNewsletterSubscriber,
    subscribe_to_newsletter: service.subscribeToNewsletter,
    unsubscribe_from_newsletter: service.unsubscribeFromNewsletter,
  })),
)
