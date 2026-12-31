import { dirname, join } from 'node:path'
import { parseArgs } from 'node:util'

import { BunRuntime, BunServices } from '@effect/platform-bun'
import { Clock, Console, Effect, Match, Schema } from 'effect'

import { inspectSource, readState, restoreArchive, runArchive, statePathFor } from './archive'
import {
  ArchiveError,
  archiveRepository,
  defaultConfigPath,
  expandPath,
  readConfig,
} from './config'
import { installAgent } from './launch-agent'
import { withArchiveLock } from './lock'
import { requireSuccess } from './process'
import { Restic, resticLayer } from './restic'

const Command = Schema.Literals([
  'help',
  'init',
  'run',
  'scheduled',
  'status',
  'snapshots',
  'check',
  'verify',
  'restore',
  'install',
])

const program = Effect.gen(function* () {
  const args = yield* Effect.try({
    try: () =>
      parseArgs({
        args: process.argv.slice(2),
        allowPositionals: true,
        strict: true,
        options: {
          config: { type: 'string' },
          snapshot: { type: 'string' },
          target: { type: 'string' },
        },
      }),
    catch: () => new ArchiveError({ message: 'Invalid arguments; run bun run media-archive:help' }),
  })

  if (args.positionals.length > 1)
    return yield* new ArchiveError({ message: 'Expected one Media Archive command' })

  const command = yield* Schema.decodeUnknownEffect(Command)(args.positionals[0] ?? 'help').pipe(
    Effect.mapError(
      () =>
        new ArchiveError({
          message: 'Unknown Media Archive command; run bun run media-archive:help',
        }),
    ),
  )

  if (command === 'help') {
    return yield* Console.log(
      `Media Archive: init | run | status | snapshots | check | verify | restore | install
--config <path> defaults to ${defaultConfigPath}
restore requires --snapshot <full-id> --target <new-directory>
init creates the encrypted repository. install enables hourly scheduling.
run backs up now. scheduled backs up daily and checks integrity weekly.
check verifies metadata. verify also downloads and checks all archived data.
No command prunes snapshots or deletes source files.`,
    )
  }

  if (command !== 'restore' && (args.values.snapshot || args.values.target)) {
    return yield* new ArchiveError({ message: '--snapshot and --target apply only to restore' })
  }

  const configPath = expandPath(args.values.config ?? defaultConfigPath)
  const config = yield* readConfig(configPath)
  const repository = archiveRepository(config)
  const identity = JSON.stringify({ repository, source: config.source, hostname: config.hostname })
  const statePath = statePathFor(configPath)

  if (command === 'status') {
    const state = yield* readState(statePath, identity)
    const now = yield* Clock.currentTimeMillis

    return yield* Console.log(
      JSON.stringify(
        {
          ...state,
          stale: !state.lastBackup || now - state.lastBackup.time > 259200000,
          configuration: configPath,
        },
        null,
        2,
      ),
    )
  }

  const archive = resticLayer({
    command: [
      config.deadboltPath,
      'run',
      // Restic requires AWS_* names for its S3-compatible backend; these are R2 credentials, not AWS credentials.
      '--env',
      `AWS_ACCESS_KEY_ID=${config.accessKeyReference}`,
      '--env',
      `AWS_SECRET_ACCESS_KEY=${config.secretKeyReference}`,
      '--env',
      `RESTIC_PASSWORD=${config.passwordReference}`,
      '--',
      config.resticPath,
    ],
    environment: {
      AWS_DEFAULT_REGION: 'auto',
      RESTIC_CACHE_DIR: join(dirname(configPath), 'cache'),
    },
    repository,
    source: config.source,
    hostname: config.hostname,
  })

  if (command === 'install') {
    return yield* Effect.gen(function* () {
      yield* inspectSource(config.source)
      const restic = yield* Restic

      if (!(yield* restic.latest)) {
        return yield* new ArchiveError({
          message: 'Complete and verify an initial backup before installing the scheduler',
        })
      }

      return yield* installAgent(configPath)
    }).pipe(
      Effect.provide(archive),
      Effect.flatMap((result) => Console.log(JSON.stringify(result, null, 2))),
    )
  }

  const execute = Effect.gen(function* () {
    const restic = yield* Restic

    return yield* Match.value(command).pipe(
      Match.when('init', () => restic.initialize.pipe(Effect.as({ outcome: 'initialized' }))),
      Match.when('snapshots', () => restic.snapshots),
      Match.when('check', () =>
        restic.check(false).pipe(Effect.as({ outcome: 'metadata-checked' })),
      ),
      Match.when('verify', () => restic.check(true).pipe(Effect.as({ outcome: 'data-verified' }))),
      Match.when('restore', () => {
        if (!args.values.snapshot || !args.values.target)
          return Effect.fail(
            new ArchiveError({ message: 'Restore requires --snapshot and --target' }),
          )

        return restoreArchive(config.source, args.values.snapshot, expandPath(args.values.target))
      }),
      Match.when(Match.is('run', 'scheduled'), () =>
        runArchive({
          source: config.source,
          identity,
          statePath,
          backupIntervalSeconds: config.backupIntervalSeconds,
          checkIntervalSeconds: config.checkIntervalSeconds,
          force: command === 'run',
        }),
      ),
      Match.exhaustive,
    )
  }).pipe(Effect.provide(archive))

  const work = withArchiveLock(join(dirname(configPath), 'operation.lock'), execute)

  return yield* work.pipe(
    Effect.flatMap((result) => Console.log(JSON.stringify(result, null, 2))),
    Effect.catch((error) =>
      Effect.gen(function* () {
        if (command === 'scheduled' && config.notifications) {
          const state = yield* readState(statePath, identity)

          if (state.failures === 3 || (state.failures > 3 && state.failures % 24 === 0)) {
            yield* requireSuccess(
              [
                '/usr/bin/osascript',
                '-e',
                'display notification "Media Archive has not completed successfully. Run bun run media-archive:status in GBFM." with title "GBFM backup needs attention"',
              ],
              { operation: 'Notify archive failure', timeoutSeconds: 10 },
            ).pipe(
              Effect.catch(() =>
                Effect.logWarning('Could not display archive failure notification'),
              ),
            )
          }
        }

        return yield* Effect.fail(error)
      }),
    ),
  )
})

BunRuntime.runMain(
  program.pipe(
    Effect.provide(BunServices.layer),
    Effect.catch((error) =>
      Console.error(
        error instanceof ArchiveError
          ? error.message
          : 'Media Archive could not complete; check local configuration and filesystem permissions',
      ).pipe(
        Effect.andThen(
          Effect.sync(() => {
            process.exitCode = 1
          }),
        ),
      ),
    ),
  ),
)
