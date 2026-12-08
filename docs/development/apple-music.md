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

The private key is redacted in runtime configuration. Only the signing adapter unwraps it. Each album request gets a fresh five-minute developer JWT, with 30 seconds of issued-at leeway. Tokens and keys never reach frontend bindings, public responses, or diagnostics. No listener account or Music User Token is needed.

Without credentials, local services still start, but exact Apple album imports fail explicitly. Partial or malformed configuration disables only Apple imports and emits a value-free configuration diagnostic; unrelated routes remain available. Key-import and signing failures have separate safe diagnostics. HTTP authentication failures, missing albums, rate limits and transport errors remain typed import failures. Redirects are rejected rather than forwarding the bearer token.

## Verification and release

- Probe the exact source IDs and storefront against Apple before changing catalogue data.
- Run `bun precommit`, the provider and scraper suites, configuration tests, and the real Workers adapter tests.
- The Workers tests independently verify ES256 signatures and prove redirects do not contact their destination.
- Review and merge the PR before the existing Release and Alchemy deployment workflows run.
- After deployment, retry the original imports through MCP with their original request identities. Do not silently replace expired identities or substitute another release.
- Only update an existing album-list tweet after every required native entity and its artwork has been verified.

References: [developer tokens](https://developer.apple.com/documentation/applemusicapi/generating-developer-tokens), [Media IDs and private keys](https://developer.apple.com/help/account/configure-app-capabilities/create-a-media-identifier-and-private-key/).
