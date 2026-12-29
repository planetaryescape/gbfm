# Apple Music album imports

Apple album imports use the authenticated Apple Music catalogue API, not the public iTunes Lookup endpoint.

```text
MCP album import
  -> existing import service and scraper
  -> AppleMusicAlbumProvider
     -> five-minute ES256 developer token
     -> GET /v1/catalog/{storefront}/albums/{exactId}
  -> existing album validation and persistence
```

The provider preserves the source URL, requires the returned album ID to match, and resolves Apple's artwork template to a 600-pixel image. It ignores track relationships and does not import individual tracks. Apple song-selection URLs keep their existing discovery path. No database migration, MCP contract change or additional MCP OAuth scope is required.

## Credentials

Register a Media ID with MusicKit enabled, then associate a Media Services key with it. Keep unrelated services disabled.

Back up the one-time `.p8` download in 1Password before removing the local copy. The Apple login password is not used by GBFM.

Set these GitHub Actions repository secrets through a secure stdin or secret-injection flow:

| Secret | Value |
| --- | --- |
| `APPLE_MUSIC_TEAM_ID` | Apple Developer Team ID |
| `APPLE_MUSIC_KEY_ID` | MusicKit key ID |
| `APPLE_MUSIC_PRIVATE_KEY` | Original multiline PKCS#8 private key |

The deployment workflow refuses missing values. Alchemy maps them to `AppleMusicTeamId`, `AppleMusicKeyId` and `AppleMusicPrivateKey` in the existing stage-scoped Cloudflare Secrets Store. Local development uses the same environment names through Alchemy's existing secret-text bindings.

The private key is redacted in runtime configuration. Only the signing adapter unwraps it. Each album request gets a fresh five-minute developer JWT, with 30 seconds of issued-at leeway. Catalogue tokens and signing keys never reach frontend bindings, public responses, or diagnostics. No listener account or Music User Token is needed for catalogue imports.

Without credentials, local services still start, but exact Apple album imports fail explicitly. Partial or malformed configuration disables only Apple imports and emits a value-free configuration diagnostic; unrelated routes remain available. Key-import and signing failures have separate safe diagnostics. HTTP authentication failures, missing albums, rate limits and transport errors remain typed import failures. Redirects are rejected rather than forwarding the bearer token.

## Browser listening

The WWW integration is an admin-only preview. It adds Apple actions to existing Spotlight and tweet music cards, plus a private-playlist export at the end of a Spotlight. Spotify device selection and playback remain separate. It does not implement native mobile playback or obtain audio files.

`POST /api/apple-music/token` requires an authenticated GBFM admin session and deliberately returns a browser developer token, not the private key. Responses are `private, no-store` and vary by Origin. Requests without an allowed Origin fail before signing. Production accepts the configured frontend and canonical GBFM origins, not development localhost origins. Nonproduction also accepts exact HTTP(S) loopback origins on arbitrary preview ports. Each token includes only the requesting origin and lasts twelve hours. The origin claim limits browser reuse; it is not authentication or protection against scripts that forge headers. Authentication is enforced by the API, not just the UI. Public rollout still requires an explicit abuse-limiting policy.

MusicKit loads from Apple's CDN in the browser. Apple owns listener sign-in and Music User Token management. The GBFM server never receives that listener token or persists it in its database. Tokens do not enter SSR state, command arguments, logs or telemetry. A fresh application root clears restored Apple authorization before enabling controls; the preview therefore requires an explicit connection after reload instead of inheriting another GBFM account's grant. The browser setup expires after twelve hours and asks the listener to reload rather than assuming undocumented hot token replacement.

Song links resolve to available equivalents in the listener's storefront before playback, queueing or saving. Missing equivalents fail explicitly. Playlist export includes exact Apple song links in music cards and tracklists, preserves their editorial order and removes duplicates. All tracks resolve before the creation request. There is no automatic retry of library writes. Once the creation request succeeds or its outcome is uncertain, that document's export is disabled for the current app session, keyed by content ID rather than display title. Preflight lookup failures can be retried because no write was submitted. An ambiguous failure asks the listener to inspect Apple Music before creating another. Apple library changes may appear later.

Apple, browser Spotify and the GBFM mix player pause each other when playback starts. External Spotify devices are outside that browser coordination. Scoped listeners and callback fibers end with the application. Changing GBFM identity disconnects Apple and rejects stale command results.

### MCP coverage

- Catalogue import, ISRC/UPC lookup and existing music-link editing retain their existing MCP coverage and permissions. The current enrichment lookup is ZA-specific.
- Browser developer-token issuance, Apple authorization and live playback are intentionally excluded from MCP. They belong to a consented browser session, not agent credentials.
- Apple library saves and private-playlist creation are browser-only in this slice. No server-side listener grant storage or MCP write capability is added. A future remote library workflow needs its own consent, credential ownership and retry design.
- No jobs, database migrations, secrets changes or additional OAuth scopes are required. No provider-library writes are performed during automated verification.

Official references: [MusicKit web authorization](https://js-cdn.music.apple.com/musickit/v3/docs/index.html?path=/story/user-authorization--page), [web playback and queue controls](https://js-cdn.music.apple.com/musickit/v3/docs/index.html?path=/story/reference-javascript-musickit-instance--page), [library saves](https://developer.apple.com/documentation/applemusicapi/add-a-resource-to-a-library), [playlist creation](https://developer.apple.com/documentation/applemusicapi/create-a-new-library-playlist), [storefront equivalents](https://developer.apple.com/documentation/applemusicapi/get-equivalent-ids-for-the-albums-3ce20).

Apple's [MusicKit licence terms, section 3.3.6(D)](https://developer.apple.com/support/terms/apple-developer-program-license-agreement/) require user-initiated playback and standard controls. MusicKit playback does not authorize stem extraction, audio modification or synchronization with the boneless canvas.

## Verification and release

- Probe the exact source IDs and storefront against Apple before changing catalogue data.
- Run `bun precommit`, the provider and scraper suites, configuration tests, and the real Workers adapter tests.
- The Workers tests independently verify ES256 signatures and prove redirects do not contact their destination.
- Review and merge the PR before the existing Release and Alchemy deployment workflows run.
- After deployment, retry the original imports through MCP with their original request identities. Do not silently replace expired identities or substitute another release.
- Only update an existing album-list tweet after every required native entity and its artwork has been verified.

References: [developer tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens), [Media IDs and private keys](https://developer.apple.com/help/account/configure-app-capabilities/create-a-media-identifier-and-private-key/).
