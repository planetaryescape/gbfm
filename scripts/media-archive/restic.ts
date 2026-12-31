import { Context, Effect, Layer, Schema } from 'effect'
import { ChildProcessSpawner } from 'effect/process'

import { ArchiveError, archiveTag } from './config'
import { requireSuccess, type ProcessEnvironment } from './process'

const completeTag = `${archiveTag}-complete`

const pendingTag = `${archiveTag}-pending`

const Snapshot = Schema.Struct({
  id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
  time: Schema.String.check(Schema.makeFilter((value) => Number.isFinite(Date.parse(value)))),
})

export type Snapshot = typeof Snapshot.Type

export class Restic extends Context.Service<
  Restic,
  {
    readonly initialize: Effect.Effect<void, ArchiveError>
    readonly latest: Effect.Effect<Snapshot | null, ArchiveError>
    readonly snapshots: Effect.Effect<ReadonlyArray<Snapshot>, ArchiveError>
    readonly backup: Effect.Effect<Snapshot, ArchiveError>
    readonly check: (readData: boolean) => Effect.Effect<void, ArchiveError>
    readonly restore: (snapshot: string, target: string) => Effect.Effect<void, ArchiveError>
  }
>()('gbfm/MediaArchive/Restic') {}

export const resticLayer = (options: {
  readonly command: readonly [string, ...Array<string>]
  readonly environment?: ProcessEnvironment
  readonly repository: string
  readonly source: string
  readonly hostname: string
}) =>
  Layer.effect(
    Restic,
    Effect.gen(function* () {
      const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

      const invoke = Effect.fn('MediaArchive.Restic.invoke')(function* (
        operation: string,
        args: ReadonlyArray<string>,
        capture = false,
      ) {
        return yield* requireSuccess(
          [...options.command, '--repo', options.repository, '--retry-lock', '0s', ...args],
          {
            operation,
            capture,
            environment: options.environment ?? {},
            timeoutSeconds: capture || operation === 'Initialize archive' ? 600 : 43200,
          },
        ).pipe(Effect.provideService(ChildProcessSpawner.ChildProcessSpawner, spawner))
      })

      const snapshots = Effect.fn('MediaArchive.Restic.snapshots')(function* (
        count: number,
        tag = completeTag,
      ) {
        const text = yield* invoke(
          'Read archive snapshots',
          [
            'snapshots',
            '--json',
            '--latest',
            String(count),
            '--path',
            options.source,
            '--host',
            options.hostname,
            '--tag',
            `${archiveTag},${tag}`,
          ],
          true,
        )

        const snapshots = yield* Schema.decodeUnknownEffect(
          Schema.fromJsonString(Schema.Array(Snapshot)),
        )(text).pipe(
          Effect.mapError(() => new ArchiveError({ message: 'Invalid Restic snapshot response' })),
        )

        return snapshots
      })

      const latest = snapshots(1).pipe(Effect.map((items) => items.at(-1) ?? null))

      const backup = Effect.fn('MediaArchive.Restic.backup')(function* () {
        yield* invoke('Back up media', [
          'backup',
          '--quiet',
          '--host',
          options.hostname,
          '--tag',
          `${archiveTag},${pendingTag}`,
          '--',
          options.source,
        ])
        const pending = (yield* snapshots(1, pendingTag)).at(-1)

        if (!pending) {
          return yield* new ArchiveError({
            message: 'Backup exited successfully but its pending snapshot was not found',
          })
        }

        yield* invoke('Mark complete archive snapshot', [
          'tag',
          '--add',
          completeTag,
          '--remove',
          pendingTag,
          pending.id,
        ])

        const snapshot = yield* latest

        if (!snapshot)
          return yield* new ArchiveError({
            message: 'Backup exited successfully but no archive snapshot was found',
          })

        return snapshot
      })

      return Restic.of({
        initialize: invoke('Initialize archive', ['init']).pipe(Effect.asVoid),
        latest,
        snapshots: snapshots(100),
        backup: backup(),
        check: Effect.fn('MediaArchive.Restic.check')(function* (readData: boolean) {
          yield* invoke('Check archive integrity', readData ? ['check', '--read-data'] : ['check'])
        }),
        restore: Effect.fn('MediaArchive.Restic.restore')(function* (
          snapshot: string,
          target: string,
        ) {
          if (!/^[a-f0-9]{64}$/.test(snapshot)) {
            return yield* new ArchiveError({
              message: 'Restore requires a full snapshot ID from media-archive:snapshots',
            })
          }

          return yield* invoke('Restore archive', [
            'restore',
            snapshot,
            '--target',
            target,
            '--verify',
          ]).pipe(Effect.asVoid)
        }),
      })
    }),
  )
