# Listening maps

Listening maps use the editorial post's normal `/editorial/:slug` URL. A supported
`::canvas{name="boneless"}` directive selects the map. `?layout=text` opens the
original article, whose Explore map link returns to the default presentation.
The map navigation links to Home, Editorial and the text presentation.

## Private discovery

The Editorial list uses `/api/content/editorial-summaries`. Signed-in readers see
published posts, their own drafts and drafts explicitly shared with them. Draft
cards retain the Draft badge; supported canvases also show Listening map.
Summaries expose only the canvas name, not the article body or private media.

The list and its pagination use the same draft-reader predicate as editorial
detail, without granting admins access to every private draft. Responses remain
`private, no-store` and vary by cookie and authorization. Revoking a viewer grant
removes both discovery and detail access on the next request.

Search, profiles, feeds, sitemaps and the compiled public editorial list do not
include shared drafts.

## Media and activation

Private map assets are served through the editorial's authorized canvas endpoint.
Every R2 object must carry matching `post-id` metadata. Keep the directive absent
until the deployed runtime and private assets are ready. A successful release is
not evidence that a particular draft or its audio has been provisioned.

## Track collection and playlist workflow

Map selections stay ordered in browser storage scoped by canvas, content ID and GBFM identity. Anonymous picks keep the legacy canvas key; the first signed-in scope that reads them migrates them into its scoped key and removes the legacy entry. The selected target playlist is stored in the same user and content scope.

The playlist panel keeps the existing Spotify link copy and whole-walk actions. For connected Spotify sessions it can load the listener's owned or collaborative playlists, inspect the chosen playlist, and append only missing exact Spotify track URIs after a clear button click. It never removes, replaces or reorders remote tracks and never writes in the background. A definite Spotify rejection can be retried; an unconfirmed append locks that target for the session until the listener checks Spotify and reloads.

Administrators with the existing Apple Music preview can connect Apple Music and create a new private playlist from exact Apple song links in the selection. Apple Music connections are still admin-only and do not offer existing-playlist target sync; that needs a new listener authorization, contract and consent design. Playlist operations use the existing browser Spotify scopes and add no server storage, backend endpoints or MCP tools.

## MCP coverage

`get_post` and `update_draft` cover reading and selecting a draft's presentation.
`search_creators`, `list_draft_post_viewers`, `add_draft_post_viewer` and
`revoke_draft_post_viewer` cover recipient resolution and owner-managed grants.
Existing version checks and retry identities apply.

`list_published_posts` remains published-only. Personalized Editorial browsing is
an authenticated website read, not an expansion of that tool's visibility.
Map panning and browser audio controls are intentionally browser-only. Private R2
asset provisioning and metadata repair are operator maintenance, not exposed by
the current MCP tool catalog.

The private canvas playlist snapshot is an authenticated website read, not a
public playlist API or MCP read. Its binding object and post-id metadata are
operator-provisioned; existing playlist editing tools do not provision it.
No playlist mutation, publication or discovery capability is added.
`GET /api/content/posts/:slug/canvas/playlist` returns the unpublished playlist
revision and up to 100 complete ordered track records, containing only GBFM
track ID, position, title and artist names. Larger playlists fail closed. The
server reads `private/canvases/boneless/playlist.json` from user content, with
matching `post-id` metadata and JSON `{ "postId": "...", "playlistId": "..." }`.

Regression coverage exercises shared discovery, counts and pagination,
anonymous exclusion, revocation, private media authorization, summary-to-card
projection, map navigation and text fallback through the existing D1 and WWW
test suites. Live signed-in browser and audio checks are still required at
activation.
