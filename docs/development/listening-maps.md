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

Map selections stay ordered in browser storage scoped by canvas, content ID and GBFM identity. The selected target playlist is stored in the same user and content scope. This storage is device-local, not cross-device server state.

Collection identity uses a stable recording key, never the demo position or display title. When a track supplies a canonical catalogue `entityId`, its recording key is `gbfm:track:<entityId>`. Otherwise it falls back to a stable provider recording ID such as `spotify:track:<id>`. Legacy scoped selections and provider IDs are migrated to the current canonical recording key when the track is loaded; new writes contain only recording keys. The current prototype Boneless tracks do not yet carry canonical catalogue entity IDs, so their selections use Spotify recording IDs until the canonical map source is approved and populated with entity IDs. The hardcoded demo positions remain only as migration aliases for existing scoped picks.

The legacy unscoped `gbfm:canvas:<name>:playlist` key is not read, written, migrated or removed automatically because its previous owner is unknown. Any existing value is preserved untouched and quarantined pending an explicit recovery design; anonymous and signed-in users start from their own scoped keys.

The playlist panel keeps the existing Spotify link copy and whole-walk actions. For connected Spotify sessions it can load only playlists the listener owns, inspect the chosen playlist, and append missing exact Spotify track URIs after a clear button click. Collaborative playlists are intentionally excluded until a reliable listener-specific edit permission contract exists. Each append re-reads the full target playlist immediately before POST and recomputes missing candidates. Spotify provides no conditional append guarantee, so another writer can still race between that read and the append; duplicate-free behavior is not absolute. The workflow never removes, replaces or reorders remote tracks and never writes in the background.

An append records a persistent write-intent journal keyed by the exact Spotify account ID and playlist ID before submitting. The journal survives reload, disconnect and account routing; disconnecting cannot supersede an in-flight append and discard its outcome. The journal clears only for an acknowledged success or a proven no-write rejection. An unconfirmed append remains blocked indefinitely with no expiry or automatic retry, pending a manual recovery design. If browser storage is unavailable, playlist updates are refused. A single later playlist inspection does not clear the journal because a delayed request could still commit. This manual append workflow is not continuous background sync.

Administrators with the existing Apple Music preview can connect Apple Music and create a new private playlist from exact Apple song links in the selection. This is a one-time playlist export, not target sync. Apple Music connections are still admin-only and do not offer existing-playlist inspection or append; that needs a new listener authorization, contract and consent design. Playlist operations use the existing browser Spotify scopes and add no server storage, backend endpoints or MCP tools.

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
revision and up to 100 complete ordered track records, containing GBFM track
ID, position, title, artist names, cover image URL and verified platform links.
Larger playlists fail closed. The server reads
`private/canvases/boneless/playlist.json` from user content, with matching
`post-id` metadata and JSON `{ "postId": "...", "playlistId": "..." }`.

When the snapshot is available, the Boneless canvas renders its tracks in
playlist order instead of the hardcoded prototype list. The canonical playlist
mirrors Guide's Apple Music local Boneless playlist (66 tracks at this writing), plus
the Side Effect sample source shared by two of them.
Private `presentation.json` supplies per-track measured stem shares and colors;
tracks with presentation metadata play four private stems from
`stems/<trackId>/{drums,bass,vocals,other}.mp3` and use the original per-part
lanes, solo, seek and loop interactions. Tracks without presentation metadata
fall back to a single official preview clip from `audio/<trackId>.mp3` with a
preview waveform. Private artwork is served from `art/<trackId>.jpg`. The
prototype stem playback remains available when no snapshot is available.

Canonical stems are prepared from 30-second official previews with Demucs
`htdemucs`, converted to mp3, with loudness shares and 300-bar waveform peaks
computed the same way as the prototype: K-weighted stem energy for shares and
RMS bars normalized to the track peak. Local files are used only where no
provider preview exists, limited to a short clip. All splits remain private
and local/authorized use only. The canvas media route accepts
`audio/<id>.mp3`, `stems/<id>/<part>.mp3` and `presentation.json` with the same
authorization, byte-range and `post-id` metadata checks as other map assets.
Regenerating the private peaks file must preserve both stem and preview
waveform entries.

## Canvas layout and playback

Canonical playback and export retain the snapshot order. The spatial layout is
separate: the canonical map places measured tracks continuously by drum energy,
with square-root horizontal spacing to separate the crowded low end. Vertical
lanes avoid cover collisions. Existing dragged cover positions remain device-local
and can be restored with Reset layout. An in-world axis uses the same coordinate
function as the covers.

There are no categorical percentage buckets, view switcher or search field. Drum energy is not a listening judgment about which instrument
anchors a track. Tracks without measurements have a separate unanalysed area.
The residual `other` stem is labelled Other, not Sample: separation does not
establish whether its contents are sampled.

The map fills the viewport. Site navigation tucks away until revealed from the
bottom edge, by its handle, or by keyboard focus. One floating card holds
the introduction, then the playing track: artwork, title, controls and copy. There
is no top, side or bottom bar: the card's arrow returns to editorial and the actions
menu links to the text version. The stems sheet overlays the map without moving it.
The heart saves the playing track. Saved tracks open beside the card, never at the same
time as the actions menu.

Track copy is read from the editorial post itself, so editing the post updates the
map. A track gets the prose in its own section, or its chapter's opening when it has
none. The prototype chapter "The walk" is skipped. Covers
with their own note carry a small quote mark and show that note on hover or keyboard
focus, without playing; borrowed chapter openings do neither. Tracks sharing an article section link to each other from the card, as do the tracks in
the shared-sample family. A contrast note sits at the drum-heavy end of the axis. Copy is
never generated; a track
without any shows only its title and artist.

A listening trail joins tracks in the order they were opened, including returns.
Arrows show direction, older legs fade and covers carry their stop numbers. A
minimap shows the same trail and the current view; clicking it moves the camera.
On return the map opens at the last stop and the play button continues that walk;
opening any other cover first starts a new one. The last 20 walks stay in local storage for that
browser and map, drawn as faint lines without stop numbers. They are never sent to the
server. Covers opened on any remembered walk are dimmed,
except the playing one, and brighten on hover or focus. Clear trail in the actions menu
forgets the walks and the dimming.

If audio takes longer than 120 ms to arrive, the play button, card and cover show it loading,
counting stems as they decode. Pressing play or Space again cancels it.

Stems opens a sheet along the bottom with a shared time ruler and aligned waveforms;
it is hidden otherwise.
The drum comparison changes gain on the running sources without seeking,
retiming or rewriting audio. Repeat sits with the transport in the card, and the back
button restarts the track after three seconds. Volume and collection/export actions
remain in the actions menu.

Keyboard shortcuts: Space plays or pauses even when a button has focus (Enter still
presses it), left and right skip tracks, R toggles repeat, M mutes, 1 to 4 toggle drums,
bass, vocals and other, and Shift with a number solos that stem. Stem keys open the Stems
sheet. Up, down and Shift with any arrow pan the map. Handled shortcuts play a short Web
Audio cue that follows the volume and stays silent while muted; mouse clicks do not. The collection panel has an explicit close action;
Spotify export controls are disclosed separately. No listening-note editor,
tagging interface or user-scoring feature is included.

Artwork requests are deferred with an IntersectionObserver rooted in the canvas,
including a 900px prefetch margin, nearest covers first. Each cover holds its place with
a tile in its own colour, then the decoded image fades and sharpens in. The deck fetches audio on selection, preloads
the next playlist track and retains at most three decoded track entries in memory.
Private media responses remain `private, no-store`; in-session buffer reuse is
not persistent HTTP caching. Authorization and private response headers are
unchanged.

The backdrop is the site's flat `--background`. A soft glow in the playing cover's
colour sits behind it and follows the low end of the audio; it rests when playback
stops and stays still for reduced motion. The canvas inherits the active site
theme and uses only shared semantic tokens; it must not force a theme of its own.
Waveforms repaint when the site theme changes.

These changes are browser presentation only. Playlist membership editing remains
covered by the existing version-checked MCP playlist tools. Spatial placement,
canvas navigation and playback controls are intentionally browser-only; this layout
adds no server writes, permissions or MCP contracts.

### Beat and bar estimates

Private presentation entries can also carry `rhythm`: BPM, beats per bar, beat
and downbeat times in excerpt-relative seconds, and `candidate` or `review`
status. The player shows a short rhythm label and draws estimated bar starts on
the stem waveforms for candidates. Missing rhythm data changes nothing.

The first local analysis uses Beat This `small0` and `small1` checkpoints with
minimal postprocessing. Both run on an in-memory sum of the four existing local
stems, without downloading or saving additional music. A candidate needs at
least three complete predicted bars, at least 80% agreement within each model's
bar counts, beat-interval variation below 15%, matching beat counts across the
models, tempo agreement within 5%, and aligned downbeats within 100 ms for at
least 75% of the shorter downbeat sequence. These are screening rules, not a
calibrated probability or a manual listening check.

Beats per bar do not establish the notation denominator. In particular, a
two-pulse reading may be half-time 4/4 rather than 2/4. The UI therefore displays
beat counts rather than inventing a time signature. The two checkpoints share
an architecture and training approach; their agreement is not independent
ground truth. Rhythm estimates are private operator-prepared metadata, not a
new MCP analysis endpoint.

The deeper pass adds the full-sized `final0` checkpoint, checks the original
local mix instead of a sum of encoded stems, and runs all three checkpoints on
both the mix and instrumental. Meter candidates require at least three usable
checks spanning two checkpoints and both input types. Each usable check needs
three bars, 80% repeated bar counts and beat-interval variation at most 15%;
matching beat rates differ by at most 5%. Competing supported meter groups stay
unresolved. Bar-start markers require a separate phase agreement check.

Matching bar spans with different pulse rates are retained as optional
`pulseOptions`, not converted to a notation denominator. The map can display
both readings and draw their shared bar starts. The private local evidence view
retains all six predictions for every track, including unresolved cases. It is
an operator study aid, not a production route or MCP capability.

Method reference: [Beat This](https://github.com/CPJKU/beat_this), ISMIR 2024.

## Loop preparation

Optional private presentation `loop` bounds select the preferred repeating
region when Loop is enabled. Normal playback still uses the complete,
unmodified decoded clip. Operator preparation prefers complete estimated
bar spans, then beat spans where the tempo is supported. Without a usable
grid it ranks nearby clip-boundary pairs across all four stems by spectral,
waveform and level similarity, with a penalty for high vocal energy at the
cut. These are loop candidates, not listening-verified phrase annotations.

Looped playback uses temporary buffer copies. A shared 25 ms cosine-shaped
crossfade blends the tail into audio immediately before the loop start,
preserving both the loop period and the original attack at the start.
If only end post-roll exists, the head is blended instead. A full-buffer
selection without either handle uses a short 3 ms boundary bridge. It
removes a sample discontinuity without inserting silence or shortening
the selected period. The same frame plan applies to all stems and stereo
channels; source files and cached decoded originals are never modified.

Dragged selections snap to the beat grid only when both edges are within
140 ms of a beat. Otherwise the existing nearby-onset selection remains.
The loop's edges can be dragged in any lane or on the ruler, and dragging
between them on the ruler slides the loop. Edges follow the pointer and only catch on a beat line
within four pixels; Shift moves them at a tenth of the speed, and Command or Control
turns the catch off. Pinch or Command-scroll zooms the waveforms around the pointer, sideways
scrolling pans them, Z frames the loop and X shows the whole clip. Zoomed waveforms are
measured from the decoded audio, down to a quarter of a second across. Loop points update on the
running sources during the drag, and the seam is rebuilt on release. Repeat
returns to the last loop made for the open track.
Mute, solo, volume, seek, pause and loop controls continue to share one
audio clock. Loop changes rebuild playback buffers with the current clock
position retained. Selecting a point outside a region clears that region
and restores full-clip looping.

Loop analysis and private asset preparation remain operator-only. This adds
no server mutation, publication, permissions or MCP contract.

Regression coverage exercises shared discovery, counts and pagination,
anonymous exclusion, revocation, private media authorization, summary-to-card
projection, map navigation and text fallback through the existing D1 and WWW
test suites. Live signed-in browser and audio checks are still required at
activation.
