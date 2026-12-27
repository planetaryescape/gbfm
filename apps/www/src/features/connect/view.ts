import type { McpScope } from '@gbfm/core/editorial-mcp'

import type { ConsentState } from '../../domain/auth/connect'
import type { ResolvedTheme } from '../../theme'
import { appIdentity, connectionDocument, escape } from './document'
import { icons } from './icons'

const expandedScopeLabels: Record<
  Exclude<McpScope, 'posts:read' | 'drafts:write' | 'offline_access'>,
  string
> = {
  'catalogue:read': 'Read public music catalogue information',
  'catalogue:write': 'Create and edit shared catalogue records (admin only)',
  'catalogue:delete': 'Delete shared catalogue records under dependency checks (admin only)',
  'catalogue:import': 'Import music and read your import status (admin only)',
  'catalogue:propose': 'Submit your own catalogue correction proposals',
  'catalogue:inspect': 'Inspect internal catalogue quality evidence (admin only)',
  'catalogue:repair': 'Repair shared catalogue identity conflicts (admin only)',
  'content:read': 'Read published public content',
  'providers:read': 'Perform explicitly requested, bounded external provider reads',
  'playlists:write': 'Create and edit shared GBFM playlists (admin only)',
  'playlists:publish': 'Publish or unpublish GBFM playlists (admin only)',
  'playlists:delete': 'Delete GBFM playlists and their memberships (admin only)',
  'listening:read': 'Read your saved listening, collections and private notes',
  'listening:write': 'Save and edit your listening, collections and notes',
  'listening:publish': 'Change listening visibility; public listening also exposes its notes',
  'listening:delete': 'Delete your saved mixes and collections, including collection memberships',
  'favorites:read': 'Read your favorites',
  'favorites:write': 'Set or remove your favorites',
  'subscriptions:read': 'Read your subscriptions',
  'subscriptions:write': 'Set or remove your subscriptions',
  'reminders:read': 'Read your reminders',
  'reminders:write':
    'Schedule, edit, reschedule or cancel your reminders, including reminder emails to you',
  'creator:read': 'Read your authored creator content, including private content',
  'creator:write':
    'Create and edit your authored content, including live editorials, mixes, shows and releases',
  'micros:publish': 'Publish micro posts and replies as you; no announcements',
  'assets:read': 'Select public or your own authorized artwork',
  'assets:upload': 'Upload files for your authorized content',
  'content:publish':
    'Publish or unpublish your authored content, including public QR PDFs exposing draft metadata',
  'content:delete': 'Delete your authored content',
  'admin:read': 'Read aggregate admin counts, not user details or emails',
  'newsletter:read': 'Look up newsletter status for one supplied email (admin only)',
  'newsletter:write':
    'Subscribe one consenting email or unsubscribe one email without sending email (admin only)',
  'profile:read': 'Read your own profile, social links and email notification preferences',
  'profile:write':
    'Read and update your own profile, social links and email notification preferences',
  'featured:read': 'Read the homepage featured mix selection (admin only)',
  'featured:write': 'Change the homepage featured mix selection (admin only)',
}

const scopePresentation = (scope: McpScope) => {
  if (scope === 'offline_access') return { icon: icons.refresh, itemClass: 'scope-read' } as const

  if (scope.endsWith(':delete'))
    return { icon: icons.alert, itemClass: 'scope-destructive' } as const

  if (scope === 'assets:upload') return { icon: icons.upload, itemClass: 'scope-write' } as const

  if (scope.endsWith(':publish')) return { icon: icons.sparkles, itemClass: 'scope-write' } as const

  if (
    scope.endsWith(':write') ||
    scope.endsWith(':import') ||
    scope.endsWith(':propose') ||
    scope.endsWith(':repair')
  )
    return { icon: icons.edit, itemClass: 'scope-write' } as const

  return { icon: icons.eye, itemClass: 'scope-read' } as const
}

const scopeItem = (scope: McpScope) => {
  const { icon, itemClass } = scopePresentation(scope)

  if (scope === 'posts:read')
    return `<li class="${itemClass}">${icon}<span>Read your posts, including drafts and private posts</span></li>`

  if (scope === 'drafts:write')
    return `<li class="${itemClass}">${icon}<span>Create and edit your own unpublished editorial drafts, including private artwork</span></li>`

  if (scope === 'offline_access')
    return `<li class="${itemClass}">${icon}<span>Stay connected until you disconnect it</span></li>`

  return `<li class="${itemClass}">${icon}<span>${escape(expandedScopeLabels[scope])}</span></li>`
}

export const consentDocument = (
  {
    clientName: name,
    clientLogo,
    listeningRoom,
    continuation: { query, scopes },
    account,
  }: typeof ConsentState.cases.Verified.Type,
  theme?: ResolvedTheme,
) => {
  const callback = new URL(new URLSearchParams(query).get('redirect_uri') ?? '')
  const loopback = ['127.0.0.1', '[::1]', 'localhost'].includes(callback.hostname)
  const writes = scopes.includes('drafts:write')

  const expanded = scopes.some(
    (scope) => !['posts:read', 'drafts:write', 'offline_access'].includes(scope),
  )

  const destination = ['http:', 'https:'].includes(callback.protocol)
    ? callback.host
    : callback.protocol

  let heading = writes ? 'Read and draft-write access' : 'Read-only access'

  let limitation = writes
    ? 'Cannot publish, delete or edit published posts.'
    : 'Cannot create, edit, publish or delete.'

  if (expanded) {
    heading = 'Requested permissions'
    limitation =
      'Only the permissions listed above. Private content remains limited to its owner. New permissions require fresh consent.'
  }

  if (listeningRoom)
    limitation =
      'This connection can manage your private reminders. You’ll choose whether to schedule a reminder when you return.'

  return connectionDocument(
    `Connect ${name}`,
    `<div class="title-group">${appIdentity(name, clientLogo)}<h1>Connect ${escape(name)}?</h1></div>
<div class="account"><p class="identity">${icons.user}<span><span class="muted">Signed in as</span> <span class="account-name">${escape(account.name)}</span> <span class="muted">(${escape(account.email)})</span></span></p><form method="post" action="/connect/gbfm/account"><input type="hidden" name="oauth_query" value="${escape(query)}"><button class="quiet" type="submit">Use another account <span class="muted">(signs you out)</span></button></form></div>
<section class="permissions" aria-labelledby="permissions"><div class="section-head"><h2 id="permissions">${heading}</h2><span class="scope-count">${scopes.length}</span></div><ul class="scope-list">${scopes.map(scopeItem).join('')}</ul>
<div class="meta-stack"><p class="muted row">${icons.lock}<span>${limitation}</span></p>
<p class="destination row">${loopback ? icons.monitor : icons.globe}<span>Returns to <strong>${escape(destination)}</strong>${loopback ? ' <span class="muted">(app on this computer)</span>' : ''}</span></p></div></section>
<form class="actions" method="post" action="/connect/gbfm/consent"><input type="hidden" name="oauth_query" value="${escape(query)}"><button class="primary" name="decision" value="allow" type="submit">Allow connection</button><button name="decision" value="deny" type="submit">Cancel</button></form>
<footer class="connect-footer"><small>${listeningRoom ? '' : 'App names are set by developers, not verified by Goosebumps FM. '}Revoke anytime in <a href="/dashboard/connections">Connections</a>.</small></footer>`,
    theme,
  )
}
