# Media Archive

Media Archive backs up the canonical `~/goosebumps media` directory on the Mac
to an encrypted Restic repository in the private `gbfm-media-archive` R2 bucket.
It does not synchronize or delete anything on the external drive.

Restic snapshots retain originals after local edits or deletions. There is no
scheduled `forget`, `prune`, object expiration, or source deletion.

## Ownership

- `alchemy.media-archive.ts` owns a separate Alchemy stack and retained R2 bucket.
  Website deploys do not provision, modify, bind, or expose this archive.
- `scripts/media-archive/config.ts` owns configuration decoding and archive identity.
- `restic.ts` owns the Restic command adapter; `archive.ts` owns due checks,
  local checkpoints, failure state, and restore safeguards.
- `process.ts` scopes child processes and suppresses credential-bearing output.
- `launch-agent.plist`, `launch-agent.ts`, and `cli.ts` own the macOS entrypoint
  and scheduler installation. No server or MCP endpoint is added.

The archive is deliberately not available to the website's MCP interface:
backup credentials, local filesystem access, and infrastructure administration
are operator-only capabilities.

## Provisioning

Provisioning and scheduler activation are separate, explicit operations.
Review the plan before approving a deploy:

```sh
bun run media-archive:plan
bun run media-archive:deploy
```

The stack requires `--stage=prod`, uses the existing Cloudflare Alchemy state
backend under its own stack name, and reports the bucket name and account ID.
It disables public access, custom domains and CORS, retains the bucket on
removal, and does not allow force-destruction. Its only lifecycle rule aborts
incomplete multipart uploads after seven days.

Create dedicated bucket-scoped R2 Object Read & Write credentials, not website
or account-wide credentials. Restic needs to remove its repository lock objects,
so a completely write-only token does not work. Retention is not immutable:
these credentials can delete archived objects. Keep the external drive copy.

## Mac configuration

Install Restic and ensure Deadbolt is available. The current Mac uses
`/opt/homebrew/bin/restic` and `~/.local/bin/deadbolt`; verify the executable
paths on another Mac.

Copy `scripts/media-archive/config.example.json` to:

```text
~/Library/Application Support/GBFM/Media Archive/config.json
```

Set the Cloudflare account ID and Deadbolt references. The config contains
references only, never secret values. The source defaults in the example to
`~/goosebumps media`; the directory must exist, contain files, and not redirect
through a symlink. Keep the hostname stable across runs.

Store these three fields securely in a dedicated Deadbolt item:

- the bucket-scoped R2 access key ID
- the R2 secret access key
- a generated, strong Restic encryption password

Do not reuse the Cloudflare token exposed during the earlier audit.
Do not use `deadbolt show` to inspect custom secret fields. The runner uses
`deadbolt run` to inject credentials into Restic without printing them.

The vault must be accessible noninteractively to the logged-in LaunchAgent.
Test this from the Mac before enabling scheduling. A locked or unavailable
vault fails the run rather than prompting in a hidden terminal. The runner
does not weaken vault policy or arrange automatic unlocking.

Keep an independent recovery copy of the Restic password. Losing it makes the
encrypted archive unrecoverable even if R2 credentials remain available.
Cloudflare account access, the R2 credentials, the password and the repository
location are all needed for recovery on another machine.

## First backup and scheduling

From the permanent GBFM checkout, not a disposable worktree:

```sh
bun run media-archive:init
bun run media-archive:now
bun run media-archive:verify
bun run media-archive:snapshots
bun run media-archive:install
```

`init` is explicit and never happens during a scheduled run. If interrupted,
inspect the existing repository before repeating it. `verify` downloads and
checks all encrypted archive data; allow for network time and request costs.
Do a test restore before treating R2 as a verified backup.

The installer renders the versioned plist into
`~/Library/LaunchAgents/fm.goosebumps.media-archive.plist` and loads it into the
current user's GUI session. It captures the absolute Bun, CLI, and config paths.
It refuses to replace a currently running scheduler job. It does not copy
credentials into the plist or launch a shell command.

Keep the GBFM checkout and its dependencies at the installed paths. After
moving the checkout or changing Bun's location, rerun the installer. Edits to
the CLI are used on the next run; edits to the plist require reinstalling.

Launchd invokes the runner at login and hourly while the Mac is awake.
The runner makes one backup per 24 hours and one metadata integrity check per
seven days. It does not wake the Mac. Network or credential failures are tried
again at the next hourly opportunity, not in an unbounded retry loop.
An operation can take up to 12 hours; snapshot listing and initialization
have ten-minute limits. Install/update operations have shorter limits.

The local lock uses macOS `lockf` on an inherited descriptor. The helper locks
the same open file description retained by the runner; closing that descriptor
releases the kernel lock. It prevents overlapping manual and scheduled
operations and releases automatically even after the runner crashes.
The lock file stays in place to avoid unlink/reacquire races; its existence
does not mean an operation is running.
Restic also maintains remote repository locks. Never automatically unlock a
remote repository: an abandoned remote lock needs operator inspection.

Successful snapshots are Restic's durable authority. Local `state.json` is an
atomic checkpoint for scheduling and status. If a run exits after a snapshot
was committed but before the checkpoint was saved, the next due run looks up
the latest matching snapshot before uploading again. It can reuse a recent
snapshot with the same source, hostname and tag.

Backups initially carry a pending tag. Only a zero exit status permits the
runner to replace it with a complete tag. Recovery and snapshot listing select
completed snapshots only, so Restic's partial snapshots cannot masquerade as
successful backups. Interruption before promotion can leave a pending snapshot;
the next run performs another incremental backup without deleting it.

Missing, empty or redirected sources, partial backups, subprocess failures and
integrity-check failures never advance a successful backup checkpoint.
An unsuccessful weekly integrity check preserves the latest backup checkpoint
but remains a failed operation until a check succeeds.

## Status and failures

```sh
bun run media-archive:status
bun run media-archive:snapshots
bun run media-archive:check
```

Status reads local state without contacting R2 and flags a missing backup or
one older than three days. Snapshot listing queries the latest 100 matching
snapshots in R2. Manual `check` and `verify` do not change the scheduled check
checkpoint.

State and `scheduler.log` live beside the config. Logs contain sanitized
outcomes and exit codes, not raw Restic or Deadbolt stderr. After three failed
scheduled attempts, and then every 24 further failures, the runner attempts a
macOS notification. Notification delivery depends on macOS permissions.
There is no off-machine alert if the Mac is off, logged out, or the LaunchAgent
cannot start. Check status periodically; the external drive is still necessary.

To stop scheduling without deleting any backup or data:

```sh
launchctl bootout "gui/$(id -u)/fm.goosebumps.media-archive"
```

For an alternate config, pass `--config /absolute/path/config.json` to any
command. Give a separate archive its own config directory. A source,
repository or hostname change requires reviewing the old state before replacing
it; the runner never silently reuses another archive's freshness checkpoint.

## Restore

Choose a full snapshot ID from `media-archive:snapshots`:

```sh
bun run media-archive:restore --snapshot FULL_SNAPSHOT_ID --target "$HOME/Media Archive Restore"
```

The target must not already exist, overlap the source, or have a symlinked
parent. Restic recreates the source's absolute path beneath the restore target
and verifies restored content. For example, look under
`Media Archive Restore/Users/<user>/goosebumps media/`.
An interrupted restore leaves its partial target for inspection; it is not
silently erased or reused.

This is a file-level backup, not an atomic snapshot of open Ableton sessions.
Save projects before the backup and periodically verify their external
samples are inside the canonical folder.

## Verification

```sh
bun run media-archive:test
bun run media-archive:typecheck
bun precommit
```

Integration tests require Restic and use disposable local repositories with
fixture text, never production credentials, audio, or R2. They cover snapshot
recovery, retained deletions, verified restore, refused unsafe destinations,
source failures, subprocess timeout cleanup, and real macOS lock contention.
R2 provisioning and unattended credential access require separate live
verification after explicit approval.
