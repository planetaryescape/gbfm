import { Context, Effect, Layer, Option } from 'effect'
import { HttpRouter, HttpServerResponse } from 'effect/http'

import { McpPermission } from '@/mcp/authorization'
import { ConfigService } from '@/services/config.service'

import { EditorialMcpToolkit } from './editorial-mcp.routes'

export const McpGuideRoutesLive = Layer.unwrap(
  Effect.gen(function* () {
    const config = yield* ConfigService
    const settings = config.mcp

    if (!settings)
      return HttpRouter.add(
        'GET',
        '/mcp.txt',
        HttpServerResponse.text(
          'GBFM editorial MCP is unavailable in this environment. No connection URL is advertised.\n',
          { status: 503, headers: { 'cache-control': 'no-store' } },
        ),
      )

    const openCode = JSON.stringify(
      {
        $schema: 'https://opencode.ai/config.json',
        mcp: {
          servers: {
            gbfm: {
              type: 'remote',
              url: settings.resourceUrl,
              protocol: '2026-07-28',
              disabled: true,
            },
          },
        },
      },
      null,
      2,
    )

    const registeredTools = Object.values(EditorialMcpToolkit.tools)
      .toSorted((left, right) => left.name.localeCompare(right.name))
      .map((tool) => {
        const scopes = Option.match(Context.getOption(tool.annotations, McpPermission), {
          onNone: () => 'not available without declared permissions',
          onSome: (permission) => permission.scopes.join(' + '),
        })

        return `- ${tool.name}: ${scopes}`
      })
      .join('\n')

    const guide = `# Connect to GBFM MCP

Server URL: ${settings.resourceUrl}
Transport: Streamable HTTP
Required MCP protocol revision: 2026-07-28
Authorization: OAuth 2.1 public client with PKCE and dynamic client registration
Editorial read scope: posts:read
Additional capabilities require their listed scopes, resource-policy approval and consent.

## Access

Sign in with your GBFM account and approve only the capabilities you intend to use.
Editorial capabilities require a creator, editor or admin account; listener tools
do not require posts:read. Admin-only capabilities retain their current role checks.
The connection belongs to the account that approves it. Draft access is limited to
that account's authored posts, including for admins. Published posts retain their
existing visibility rules. Account eligibility is checked on protected requests.
Browser sessions and personal API keys cannot replace MCP OAuth credentials.
Never paste passwords, tokens or authorization codes into a chat or config file.

## OpenCode V2

Merge this entry into mcp.servers in ~/.config/opencode/opencode.json(c), preserving
your other settings. It starts disconnected so you can connect only when needed.

\`\`\`json
${openCode}
\`\`\`

Run /mcps, select gbfm, connect and complete the browser sign-in and consent flow.
No restart is required. To verify, ask: "List my GBFM editorial drafts."

## Registered tool catalogue

This catalogue is generated from this server's registered toolkits. Local
registration does not prove deployment, resource-policy approval, granted
scopes, consent or current tool discovery. Tool discovery filters this list
using the connection's granted scopes. Resource policy, consent, current account
role and ownership are checked separately; admin role is checked live.
Registration never expands a grant.

${registeredTools}

## Editorial drafts

- list_drafts: a bounded page of your authored, unpublished editorial posts.
- get_post: read a post by stable postId, subject to existing visibility rules.
- list_draft_post_viewers: list named viewers on your own unpublished editorial.
  Requires posts:read. Pass the previous page's next cursor as after; no email addresses are returned.
- add_draft_post_viewer and revoke_draft_post_viewer: change one account's view-only
  access to your own unpublished editorial. Require posts:read and drafts:write, a postId,
  viewerId and UUIDv4 requestId. Use an existing account ID, such as one from search_creators
  when your connection has creator:read. Share /editorial/:slug for signed-in reading.
  These tools do not edit the post, change creators, publish, or notify the viewer.
  Exact retries within 24 hours replay the original acknowledgement; changed inputs conflict.
- create_draft: create your own unpublished editorial draft with title, content and optional description.
  Requires drafts:write. Supply a new UUIDv4 requestId per draft and reuse it after a timeout.
  Identical retries within 24 hours replay the original saved result, even after later edits.
  Changed payloads conflict. Expired retries return expired and never create another draft.
- update_draft: change title, content or description of your own unpublished editorial draft.
  Requires drafts:write, a new UUIDv4 requestId per edit and the latest get_post version in
  expectedVersion. Omitted fields are preserved; description: null clears it. After a timeout,
  reuse the exact request within 24 hours to replay its saved result. A new edit requires a new requestId.
  Conflicts require rereading, not blind retries. Replayed results describe the original save,
  not the current draft; use get_post before starting another edit.
- prepare_draft_image_upload: prepare a private JPEG, PNG or WebP upload for an authored
  unpublished editorial, with its latest expectedVersion, a new requestId, byte size
  and base64 Content-MD5. PUT the original bytes within five minutes using ALL returned
  headers. The signed URL is create-only and cannot overwrite an existing object.
  Exact retries return the original URL, never extend its expiry; changed retries conflict.
- attach_draft_artwork: attach completed uploads by their preparation requestIds.
  coverUploadRequestId sets the cover. banner: { uploadRequestId, alt } inserts or replaces
  the leading standalone Markdown image while preserving a leading ::layout directive.
  Both uploads must belong to this actor and draft and be less than 24 hours old.
  Requires the latest expectedVersion and a new edit requestId. Exact retries replay the
  saved result for 24 hours; changed retries conflict. Existing prose and later images stay intact.

Connections granted only posts:read remain read-only. For draft-write access, request
posts:read drafts:write offline_access during authorization and approve fresh consent.
Use reauthorization on the existing connection. Diagnose a concrete registration
restriction before considering replacement. Refreshing a read-only token does not
add write access.
The token's granted scopes are authoritative. If an environment's resource policy
has not enabled a requested permission, authorization fails explicitly; signing
in again or refreshing a token cannot enable it. An operator must first apply an
approved, version-checked resource-policy rollout. Then request fresh consent
and verify the granted scopes and discovered tools. Existing tokens never expand.
Draft title and content must be nonblank. Content is limited to 100,000 characters,
title to 500 and description to 2,000.
The encoded draft-write request and every MCP response must also fit within 256 KiB;
read requests retain their 16 KiB limit. JSON escaping and multibyte text count toward
the byte limit, so a schema-valid draft can still be too large. Oversize bodies fail
explicitly without truncation. After an ambiguous write response, reconcile using
the same requestId, never a new create key.
Draft tools never publish, delete, change creators or edit published posts.
Separate creator, publishing and listening capabilities have their own permissions;
do not infer their availability from draft access. MCP does not control playback.

## Private mix uploads without the web uploader

- prepare_mix_audio_upload requires creator:write and assets:upload. Supply a new
  UUIDv4 requestId, filename, audio MIME type, exact original byte size and base64
  MD5. Maximum 200 MiB. PUT the raw file directly to the returned uploadUrl using
  ALL returned headers within 15 minutes. Never send base64 audio through MCP.
  The signed PUT is create-only and binds the checksum, size and owned receipt.
  Retrying identical preparation keeps the same object and original deadline;
  the signed URL may differ. Changed input conflicts. Expired keys do not renew.
- create_draft_mix requires creator:write and assets:upload. Supply a separate
  UUIDv4 requestId, the exact original preparation input as upload, an explicit
  title and canonical Markdown content. Optional description, owned showId and
  positive episodeNumber are supported. Preserve tracklist order and repeats.
  The server checks completed stored bytes before atomically attaching the upload
  to one new, owned, unpublished mix. No arbitrary audio URLs, creator overrides
  or publication fields are accepted. Upload receipts must be less than 24 hours old.
  Identical creation retries replay the original acknowledgement for 24 hours;
  changed inputs conflict. Keep both requestIds and retry identical requests after
  timeouts. Creating a draft does not publish or send notifications.
- get_draft_mix requires creator:read and the returned stable mixId. Read back
  exact saved content, structured show/episode fields, private audio URL, draft
  state and revision. Only the actor's unpublished mixes are visible.

## Mix content editing, including live mixes

- get_mix_for_edit: read a mix by id or slug, whether unpublished or already
  published, when you are a creator of the mix or an admin. Returns id, slug,
  title, exact canonical Markdown content, draft state and persisted revision.
  Requires creator:read.
- update_mix_content: replace only the canonical Markdown content of a mix by
  id or slug, whether unpublished or already published, when you are a creator
  of the mix or an admin. Requires creator:read and creator:write, the latest
  get_mix_for_edit revision as expectedRevision and a new UUIDv4 requestId.

WARNING: edits to already published mixes immediately change live pages.
update_mix_content never changes publication state, slug, title, description,
audio URL, creators, tags, artists, show/episode or artwork. Exact retries
within 24 hours replay the original committed result after current authorization
checks; changed retries and stale revisions conflict; expired keys never write
again. Both tools reuse existing creator:read and creator:write scopes and
require tool rediscovery, not fresh consent when those scopes are already
granted and allowed by policy.

## Mix and show authoring

- update_mix_metadata: change supplied title, description, slug, tags, artists,
  creators or show/episode fields. Requires creator:read and creator:write.
  Omitted fields stay unchanged; null clears nullable fields.
- create_show: create your own unpublished show with title and canonical Markdown
  content. Optional description, slug, tags and co-host IDs are supported.
  Requires creator:write; the approving account is always a host.
- get_show_for_edit: read an owned show or a show accessible to an admin by id or
  slug, including its revision and canonical content. Requires creator:read.
- update_show_metadata: change supplied title, description, slug, content, tags
  or hosts. Requires creator:read and creator:write.
- publish_mix and publish_show: publish an owned draft at its observed revision.
  Require creator:write and separately consented content:publish. Private media
  references become permanent public copies. Exact retries can repair missing
  copies after the publication receipt commits.
- prepare_artwork_upload: prepare an owned JPEG, PNG or WebP upload with a new
  requestId, exact byte size and base64 Content-MD5. Requires creator:write and
  assets:upload. PUT the original bytes using all returned headers before expiry.
- replace_mix_audio: attach completed audio using the exact original
  prepare_mix_audio_upload input, not a raw URL.
- replace_mix_artwork and replace_show_artwork: attach a completed cover and/or
  banner using the exact original prepare_artwork_upload inputs, not raw URLs.
  Replacement requires creator:write and assets:upload and checks ownership,
  stored object receipts and the observed revision before attaching assets.

Each mutation needs a UUIDv4 requestId. Updates, publication and replacements
also need expectedRevision from the latest edit read. Retry only the identical
request after a timeout; changed payloads and stale revisions conflict.
WARNING: metadata and media edits to published content change live pages.
Publication does not imply announcement delivery.

## Release authoring

- create_release: create an unpublished release for a label you own, or as an
  admin. Requires creator:write. Creation never publishes.
- get_release_for_edit: read a release for an owned label, including its revision,
  canonical content and metadata. Requires creator:read.
- update_release_metadata: edit supported metadata and content at the observed
  revision. Requires creator:read and creator:write.
- publish_release and unpublish_release: require creator:write and separately
  consented content:publish. Unpublishing does not revoke existing public copies.
- delete_release: require creator:write and content:delete. Deletes the release,
  not its label or stored media.
- prepare_release_artwork_upload and replace_release_artwork: replace cover
  artwork through an owned, verified staged upload, never a supplied raw URL.
  Require creator:write and assets:upload.

Each release mutation needs a new UUIDv4 requestId. Existing-release mutations
also require expectedRevision from an edit read. Reuse the exact request after
a timeout; changed intent and stale revisions conflict. Edits to published
releases immediately change live pages. Publication may require an identical
retry to recover public media copies after the database commit.

Audio travels from the machine holding the file to object storage, not through
the API Worker or MCP transport. Interrupted PUTs can be retried against the same
create-only URL before expiry. A 412 response may mean an earlier PUT succeeded;
retry the same creation input so the server verifies the stored object. The
existing multipart upload API and web creator are unchanged.

These tools use existing scope names, but deployment does not enable a resource
policy or expand an existing grant. Check allowed and granted scopes, approve
only missing permissions through the existing connection, then refresh discovery.
No browser uploader login is required. Private draft media is not published.

## Native quotes and verified catalogue links

- quote_micro_post: publish a native top-level quote-tweet with exact content and
  quotedPostId. Requires micros:publish. It does not reply to or edit the source.
  The quoted micro and its ancestor chain must be public and unbanned at commit.
- attach_music_link: attach one already checked exact streaming/source URL to an
  existing native artist, album or track. Requires admin and catalogue:write,
  entityType, entityId, platform, url and an observed expectedRevision from the
  entity's API response. Tidal, Apple Music and Bandcamp are supported.
  This is manual admin-attested verification, not remote provider verification.
  It never fetches URLs, guesses release matches, imports entities, overwrites
  different existing links or restores rejected links.

Both commands require a UUIDv4 requestId generated once per intended operation.
After a timeout reuse identical arguments and requestId. Replays return the
original acknowledgement for 24 hours; changed input conflicts and expired
keys never repeat a mutation. A link attachment advances its parent revision,
so read the latest revision before attaching another platform.
These tools reuse existing scopes. Deploying them requires tool rediscovery,
not fresh consent when those scopes are already granted and allowed by policy.

## Authored editorial editing, including live posts

The general tools require posts:read plus creator:write, not merely drafts:write:
- update_post: edit supplied title, content, description or slug on an authored editorial.
- prepare_post_image_upload: prepare a checked, private, create-only original image upload.
- attach_post_artwork: attach the owned image receipts as cover and/or leading Markdown banner.

Additional editorial commands are registered:
- set_published_editorial_tags: replace up to 20 distinct tags on your authored
  published editorial at the latest get_post expectedVersion. Requires posts:read
  and creator:write. Preserves body, title, slug, description, music associations,
  coauthors, artwork, type and published state.
- set_micro_music: replace the primary canonical music association on your owned
  micro with an existing public album, track or playlist, or clear it by sending
  both fields null. Requires posts:read and micros:publish. It never resolves URLs,
  imports providers or edits artwork; it preserves body, title, tags, creators,
  artwork, type and publication state. Managed published music associations stay
  frozen.
- set_editorial_coauthors: replace coauthors on your authored editorial using
  existing user IDs. Requires posts:read and creator:write. Your own user ID must
  remain in the list. Self-removal and ownership transfer are not supported.
  Other editorial fields and publication state stay unchanged.

These commands require a new UUIDv4 requestId. Identical retries within 24 hours
replay the original saved result; changed payloads and stale versions conflict, and
expired keys never write. Ownership is required; admin role alone does not bypass
ownership. Rejected self-removal never writes a revision, membership or receipt.

WARNING: edits to an already published editorial immediately affect live pages.
Each operation requires the exact postId, latest get_post expectedVersion and a new requestId.
Omitted fields stay unchanged; description:null clears it. Slugs must be unique,
at most 200 characters, and lowercase letters/digits separated by single hyphens.
Changing a slug breaks the old URL without creating a redirect. An occupied slug
returns conflict without saving other fields. Title edits do not change the slug.
No update_post parameter can publish, unpublish, change creators, change type or mutate music/thread associations.
Micro posts are excluded. Existing draft tools remain draft-only, including on replay.
The general write envelope is bounded to 256 KiB.

Published artwork uses the existing deterministic public-copy flow; unpublished content
keeps private originals. A storage failure can occur after the edit commits. Retry the exact
same request to recover currently attached public copies without repeating the edit.
Previously public image bytes are permanent. Unpublishing does not revoke them.
The source, byte size, ownership, live authority and current attachment are checked;
an original saved result is not a current-state snapshot.

creator:write uses its existing explicit resource-policy and consent checks. Registration
does not enable that permission in production or upgrade any existing draft-only grant.

Tool discovery reflects the connection's current scopes and role on each request.
Remembered tool names do not authorize calls. The existing content-read toolkit
registers seven public-content reads, which require content:read and a resource
policy explicitly allowing it:
- list_published_posts: public editorial summaries only, never source bodies or micro posts.
- get_show: public show metadata by slug, without body rendering or media URLs.
- list_show_episodes: public audio metadata under a public show; private parents and
  children remain excluded from pages and counts. Audio IDs are not music-track IDs.
- search_catalogue: metadata search in one published audio/show/post namespace;
  page limits do not bound database matching, counting or sorting work.
- get_mix: published audio mix metadata, without body, media or related-show expansion.
- get_public_profile: public user or artist-DJ identity metadata with an explicit kind;
  user lookup takes precedence and banned users do not fall back to an artist.
- get_public_collection: published collection metadata and published same-owner saves;
  individual private saves stay excluded from pages and counts.
Lists default to 20 items, maximum 50, with offset up to 10,000. Reads are safe to
retry but pages are not snapshots across concurrent edits. A missing or private
show returns not_found. These reads perform no playback, seen-state or subscription writes.
Eligible listeners can authorize content:read without posts:read only where enabled.
Production allowedScopes is unchanged; registering these tools does not activate
content:read on a resource or add it to existing grants. Fresh consent and explicit
resource-policy authorization are separate requirements. Canonical-music catalogue
and public thread tools have their own permissions and privacy checks; consult
the registered catalogue and current connection discovery.

These owner/admin reads require the listed scopes in both the grant and resource
policy; production allowedScopes remains unchanged:
- list_saved_mixes: your saved mix metadata and private notes; requires listening:read.
- list_collections: your collection metadata; requires listening:read.
- get_saved_mix: one of your saved mixes, including private notes and revision; requires listening:read.
- get_collection: one of your collections and its revision; requires listening:read.
- list_collection_mixes: a bounded page of your collection's saved mixes; requires listening:read.
- list_favorites: your favorites pointing to currently public audio; requires favorites:read.
- list_show_subscriptions: your subscriptions to currently public shows; requires subscriptions:read.
- list_music_reminders: your reminder summaries, without notes or source URLs; requires reminders:read.
- list_listening_reminders: your upcoming, sent or cancelled reminders with links, delivery state and available actions; requires reminders:read.
- get_admin_overview: fixed draft/published publishing counts; requires admin:read and a current admin role.
- get_newsletter_subscriber: status for one supplied email only; requires newsletter:read and a current admin role. No lists or unsubscribe tokens.
These reads do not change library state or send notifications. Separate listening,
favorite and subscription commands require their corresponding write permissions.
Existing grants do not gain these permissions automatically. Admin access is checked
live; demotion, bans and connection revocation do not wait for token expiry.

## Bounded content browse and people

Creator management listings require creator:read and follow the existing author
ownership and admin rules:
- list_managed_editorials: your published and unpublished editorial posts, or all
  for an admin, with optional draft filter, title/slug/body query and bounded pagination.
- list_managed_mixes: your published and unpublished mixes, or all for an admin,
  with optional tag filter, created/plays sort and bounded pagination.
- list_managed_shows: your published and unpublished shows, or all for an admin,
  with bounded pagination.
These listings return safe metadata only. Bodies, compiled content, audio and
artwork URLs, upload metadata and creator, host or artist graphs are omitted.
Admin access is checked live.

Public browse reads require content:read and use existing public visibility rules:
- list_public_shows: published show metadata and review links by bounded page.
- list_public_audio: published audio metadata by type (default mix), with optional
  tag filter and bounded pagination.
- list_public_collections: published listening collection id, title, description
  and owner display name only; no memberships, mix notes or private rows.
- get_public_release: published release metadata by slug, including tags,
  streaming links and review URL. Draft releases and releases under unpublished
  or future-dated parent labels return not_found. Release bodies and artwork URLs
  are omitted.

All content browse lists default to 20 items, accept 1 to 50 with offset 0 to
10,000, and return explicit pagination. Pages are not snapshots across concurrent
edits. Reads are safe to retry and perform no writes or playback. Oversize responses
fail as unavailable rather than truncating. These reads reuse existing creator:read
and content:read scopes; source registration does not enable policy, consent, grants
or discovery.

People reads:
- list_public_djs (content:read): active unbanned user DJs with published mix
  contributions plus published artist-DJ profiles, ordered by mix count, display
  name, kind and ID. Banned users, draft-only user entries, non-DJ artists and
  duplicate slug identities are excluded. Public metadata only, with no emails,
  roles, bans, social links or bodies. Default 20, maximum 50, offset 0 to 10,000,
  with pagination.hasMore.
- search_creators (creator:read): find active unbanned accounts by literal
  case-insensitive substring over display name or username. Query is 1 to 100
  characters; percent and underscore are ordinary characters, not wildcards.
  Returns only userId, displayName, username and public image, never email,
  password, session, token, role or ban data. Default 20, maximum 50, offset 0 to
  10,000, with pagination.hasMore. This lookup does not change coauthors.
- get_public_profile_details (content:read): curated public profile lookup by
  username, preserving user-first lookup and published artist-DJ fallback. Banned
  and missing profiles return not_found. Returns public identity, image, bio, at
  most the first 50 ordered social links and bounded public mixes, shows, editorials
  and micro posts. Content lists default to 10 items each, maximum 25 with offset
  0 to 10,000. pagination.hasMore.socialLinks explicitly reports whether more than
  50 links exist; separate hasMore flags cover the content lists. Drafts, private
  show links, emails, roles, bans and bodies never appear; no playback, provider
  calls or writes occur.

The identity-only get_public_profile read remains unchanged; get_public_profile_details
is the hydrated profile read.

## Saved listening and collections

save_mix, save_mixes, update_listening_notes, update_listening_title,
set_listening_status, create_collection, update_collection and
set_collection_membership require listening:read plus listening:write. Editing
published metadata, notes or membership immediately changes eligible public pages
without changing visibility.

save_mixes saves 1 to 200 explicitly supplied URL/title pairs privately in one
atomic batch. It canonicalizes supplied URLs without previewing or fetching
providers. One UUIDv4 requestId identifies the whole batch; identical retries
within 24 hours replay the original receipt, changed input conflicts and expired
keys never execute again. Existing saves keep their original title, notes, status
and visibility. Duplicate canonical URLs in caller order leave the first saved
row unchanged. The result reports accepted, unique and duplicate counts. All
inserts and the receipt commit or roll back together. Success is durable batch
acceptance, not provider verification, delivery or publication.

set_listening_published and set_collection_published also require listening:publish.
Publishing a saved mix exposes its notes on eligible public collections.
Publishing a collection never publishes private members automatically.

delete_saved_mix and delete_collection instead require listening:delete in addition
to listening:read and listening:write. Publishing consent never authorizes deletion.
Deleting a saved mix removes its memberships and advances affected collection
revisions; deleting a collection keeps its saved mixes. Use the observed revision
and save the requestId and exact arguments before each mutation. Identical retries
recover original receipts; stale intent requires rereading, not blind retries.

subscribe_to_newsletter separately requires newsletter:write and a current admin.
Add one email only after explicit recipient consent and an explicit admin request;
set consentConfirmed=true only for that consent. It sends no email and never
reactivates opt-outs, overrides locally recorded suppressions or edits preferences.
After uncertainty, inspect status before retrying the same normalized email.
The scope needs resource-policy approval and fresh OAuth consent, not token refresh.

unsubscribe_from_newsletter requires newsletter:write and a current admin.
Remove one explicitly supplied email from the newsletter without sending email.
Repeated calls preserve the first unsubscribe time and repair linked account
preferences if an earlier propagation failed. Read status after uncertainty;
the changed flag describes this call's subscriber transition, not prior retries.

## Personal settings, uploads and QR PDFs

Profile tools use profile:read or profile:write for your own profile, social links
and email preferences. They cannot change another account, passwords or email
addresses. Featured mix selection requires featured:read or featured:write and a
current admin role. Selection is a desired-state update, not a version reservation.

Generic upload tools require assets:upload and reuse the same checked image and
multipart capability as the website. Upload bytes directly to the returned storage
URL with the supplied headers, never encode file bytes into an MCP request.
Preparation and multipart initialization create new upload identities: do not
blindly repeat them after a timeout. Keep returned key/uploadId for part upload,
status, completion or abort. Staging alone does not attach or publish content.

generate_mix_qr_pdf and generate_show_qr_pdf require content:read and public targets.
generate_owned_mix_qr_pdf requires creator:read plus content:publish. WARNING: its
cached PDF is public and exposes the draft slug, title and creator names, even
though the mix itself remains unpublished. Generate it only with explicit intent
to disclose those fields. It never exposes audio or body content. Existing public
PDF copies remain governed by the shared cache cleanup lifecycle, not unpublication.

## Catalogue and playlists

Manual catalogue creation and link removal/rejection require the listed catalogue
permissions and a current admin role. Use native GBFM entity IDs, preserve request
identities and read the latest entity revision before an existing-entity mutation.

Admin catalogue deletion uses get_music_entity_for_edit plus delete_artist,
delete_album, delete_track and delete_label. Every call requires a current admin
role and both catalogue:read and catalogue:delete. Read the target with
get_music_entity_for_edit, then send its revision as expectedRevision with a new
UUIDv4 requestId. Blocking dependencies return conflict: recording credits for an
artist, authored post references for an album or track, and releases for a label.
Deletion removes only the named entity, its links, entity labels, resolved source
identities and kind-specific dependent cleanup such as cascading memberships; it
never deletes related artists, albums, tracks, labels, posts, releases or stored
media. Identical authorized retries within 24 hours replay the original deletion
receipt after the row is gone; changed payloads or stale revisions conflict, and
fresh keys on missing rows return not_found. Expired keys never write. Admin role
is checked live, including on replay, and catalogue:delete does not expand
catalogue:read or existing grants.

Stored link reads get_music_links, find_platform_equivalent,
find_missing_platform_links and compare_music_sources require catalogue:read.
They inspect stored links only, never fetch providers and do not prove musical
equivalence. check_music_link_health is intentionally withheld pending an
approved trusted egress transport; do not expect or promise a health tool.

Playlist reads include public listing and edit reads. Deletion requires the
separate playlists:delete scope; publication permission does not authorize it.
add_playlist_track_from_url first saves the exact accepted intent. Provider
catalogue import may commit even if a concurrent playlist edit prevents membership
from changing. This workflow is not atomic across catalogue and playlist state.
Retry only the original requestId and arguments; do not silently rebase its revision.

get_playlist_import_status reads only the approving account's operation status.
A synchronous URL-add does not create an asynchronous import-status record.
Status evidence is not proof that every external provider action completed.
import_playlist_from_url and sync_playlist_links are registered provider workflows.
Both require all four scopes: playlists:write, catalogue:write, catalogue:import
and providers:read, plus live admin authority. Acceptance is not completion.
- import_playlist_from_url accepts an exact Spotify playlist URL, a new UUIDv4
  requestId and optional itemLimit from 1 to 500 (default 500). Its optional
  overwritePolicy is preserve by default or replace_members. Despite its name,
  replace_members does not delete or reconcile existing playlist memberships.
- sync_playlist_links requires playlistId, its latest expectedRevision and a new
  UUIDv4 requestId. The playlist must have an exact verified Spotify source link
  resolved to that GBFM playlist. Sync refreshes playlist metadata and enriches
  current members' links; it preserves membership, order and positions.

Keep the returned operationId and read get_playlist_import_status. Identical
admission retries replay the original accepted intent; changed requests conflict.
Worker execution rechecks persisted authority and uses bounded import and
enrichment phases. Initial track import preserves existing artwork; subsequent
current-member enrichment uses staged best-effort artwork delivery. Pending
artwork is not delivered artwork. A stopped post-commit artwork attempt may
remain pending; later orchestrator passes do not automatically recover it.
Ordinary enrichment item failures continue and yield partial,
not completed; authority or status failures stop later work. Terminal duplicate
delivery does not repeat provider work. There is no separate terminal-retry or
cancel tool; guarded playlist deletion retires its attached import statuses.
Registration does not prove deployment, worker activation, granted scopes or
current client discovery.

preview_metadata_changes is a read-only admin preview of supported music metadata,
genre, album-type, track-album, artist-credit and label-affiliation changes, requires catalogue:write
and returns applyAvailable=true. apply_metadata_changes applies one supported
change using the preview's observed expectedRevision and exact references plus a
new UUIDv4 requestId. It requires admin authority and catalogue:write. Identical
retries replay the original result for 24 hours; stale revisions and changed
intent conflict. Identity, slugs, ownership, publication and artwork are unchanged.
import_music_url handles one exact artist, album or track URL for an admin with
catalogue:write, catalogue:import and providers:read; use import_playlist_from_url
for the separate bounded playlist workflow. Pending, uploading and
association_pending artwork are not delivery, and no automatic background
completion is promised. Retry only the identical input
and requestId; get_music_import_status is read-only and does not fetch providers,
upload artwork or create records.

## Private music reminders

Reminder commands require separately granted reminders:write:
- create_music_reminder: schedule a private reminder email to your own account.
- update_music_reminder: edit an owned reminder's supplied metadata. Omitted
  fields are preserved; nullable fields can be explicitly cleared. Requires the
  latest commandRevision as expectedRevision and cannot bypass delivery fences.
- reschedule_music_reminder: change an unsent reminder's scheduled time.
- cancel_music_reminder: cancel before delivery may have started.

Ask the user for a date, time and timezone if they have not supplied them. Convert
the agreed time to a calendar-valid UTC reminderDate ending in Z. Never infer a
schedule from a listening intention alone. Owner and recipient come from the
authenticated account, not caller-supplied fields.

Save a UUIDv4 requestId and the exact input before each command. Identical retries
within 24 hours return the original receipt, even after a later edit or cancellation.
Changed input with the same key conflicts; expired keys never execute again.
Success acknowledges a durable schedule or cancellation, not email delivery.
Existing queue/sweep recovery remains at-least-once, so duplicate email is possible
after provider acceptance followed by a failed terminal write.

Update, reschedule and cancel require expectedRevision from the commandRevision observed
when reading the reminder. Stale intent conflicts; do not silently reread a revision
and retry the old command. A delivery_may_have_started conflict means cancellation
cannot promise recall. Cancellation retains a private tombstone.

Read and write permissions are independent. Both reminder reads require
reminders:read. list_listening_reminders uses a cursor for the same view and
connection. Existing reminders:read grants can use it after tool rediscovery.
Registration does not change production resource policy or existing grants.

## Other clients, including Claude Code

Use the server URL above only with a client that supports Streamable HTTP, OAuth
public-client PKCE with dynamic registration, and MCP revision 2026-07-28. Older
protocol revisions are not supported. This guide does not claim compatibility
with clients that cannot select or negotiate that revision.

## Disconnect and environments

Manage and revoke your approved applications at:
${new URL('/dashboard/connections', config.urls.frontend).href}

Revoking one application does not disconnect another. Disconnecting in the client
is not a substitute for revoking its GBFM authorization.
Local, preview and production connections have separate accounts, grants and data.
Use separate client entries for each environment; there is no fallback between them.
Local .localhost addresses require a client on your machine and trust in the local
Portless CA. Do not disable TLS certificate verification or expose local data via a tunnel.
`

    return HttpRouter.add(
      'GET',
      '/mcp.txt',
      HttpServerResponse.text(guide, { headers: { 'cache-control': 'no-store' } }),
    )
  }),
)
