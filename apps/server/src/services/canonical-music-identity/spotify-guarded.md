# Guarded Spotify snapshot and resolved-source write slice

`makeSpotifyPlaylistSnapshot` reads one ordered page from the supplied Spotify
SDK playlist transport. It limits requested pages to 50 items and totals to
100,000, checks source identity and Spotify's snapshot version before and after
the page, and interrupts provider work on timeout. The returned snapshot ID is
a Spotify version identifier, not a content hash. Local, unavailable, and
non-track entries retain their positions as `unavailable`.
Nonzero offsets require the previously persisted snapshot version; the page
reader never persists that version or advances a worker checkpoint itself.

`makeBoundedSpotifySnapshots(credentials, fetcher)` is the scoped composition
for these adapters. It installs a Spotify SDK HTTP layer that limits each token
or metadata response to 1 MiB before JSON decoding, restricts destinations and
methods, rejects redirects, and propagates interruption to body reads. The SDK
session is scoped and no persistent token store is configured. Its client secret
is passed as `Redacted` and unwrapped only at the SDK boundary. Bare adapter
factories only provide their own parsed-output bounds; callers must not treat an
arbitrary SDK client as the bounded composition.

`makeSpotifySnapshotProvider` reads track or playlist metadata with one SDK
call. It does not paginate playlist
tracks. Album and artist snapshots are unavailable. Artwork, discovered links,
and source claims are not persisted by this slice.

`makeGuardedSpotifyRefresh` takes a D1 binding, admitted provider and clock.
Commands require a stable operation key, fresh authority checkpoint, exact
Spotify source already resolved to the target, expected revision and explicit
overwrite selection. Artwork overwrite is rejected. The original bounded
receipt is replayed under fresh authority; a provider call is not a transaction.
An unavailable response must be reconciled with the identical key and input.

`makeGuardedSpotifyImport` accepts a recovered Spotify source key, real
checkpoint and durable operation key. It uses `resolvePreparedSource` with
required guarded persistence to claim and resolve the source, create or reuse
the canonical track or playlist, and commit the original receipt in the same
D1 batch. The caller supplies no canonical entity ID or expected revision for a
new source. A coupled child builder receives the resolved `entityId`, physical
attempt context and fence inside that batch. It has the same authorization,
fencing and postcondition obligations below. A track or playlist may seed
required or best-effort artwork in the same batch; recover it using the existing
`MusicImportArtwork` service and `spotifyImportNormalizedInput` with fresh
authority. Playlist work requires `playlists:write` and the worker's live guard
at every recovery checkpoint. The receipt and artwork stage do not imply an
external upload was atomic with D1.

For a track item, `coupled` allows a trusted same-D1 owner to include item,
membership and cursor statements in that operation batch. The owner must:

- supply stable child receipt keys and immutable normalized item intent from
  durable state, not invent an actor, request ID, revision, or permission;
- check current parent/import access in `authorize`, including replay;
- include the supplied `fence` in every coupled DML statement;
- return an `assertApplied` that proves every intended item, membership, and
  cursor postcondition for this physical attempt;
- return only a bounded, non-secret original receipt projection.

The operation store executes the canonical statement, asserts its winner,
executes the coupled statements and asserts both final conditions before
committing the receipt. A missing or false assertion rolls back the D1 batch.
The generic seam cannot verify that a caller's arbitrary SQL builder fulfills
its contract. The playlist owner must implement and test its actual adapter.
This is not source-claim completion, new-entity import, playlist worker
activation, MCP registration, or proof of all-writer closure.
