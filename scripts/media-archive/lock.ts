import { open } from 'node:fs/promises'
import { dirname } from 'node:path'

import { Effect, FileSystem } from 'effect'

import { ArchiveError } from './config'

export const withArchiveLock = Effect.fn('MediaArchive.withArchiveLock')(function* <A, E, R>(
  path: string,
  work: Effect.Effect<A, E, R>,
) {
  if (process.platform !== 'darwin') {
    return yield* new ArchiveError({ message: 'The scheduled archive runner requires macOS' })
  }

  const fs = yield* FileSystem.FileSystem
  yield* fs.makeDirectory(dirname(path), { recursive: true, mode: 0o700 })

  return yield* Effect.acquireUseRelease(
    Effect.tryPromise({
      try: () => open(path, 'a', 0o600),
      catch: () => new ArchiveError({ message: 'Cannot open the archive lock file' }),
    }),
    (file) =>
      Effect.gen(function* () {
        const result = yield* Effect.try({
          try: () =>
            Bun.spawnSync(['/usr/bin/lockf', '-s', '-t', '0', '0'], {
              stdin: file.fd,
              stdout: 'ignore',
              stderr: 'ignore',
            }),
          catch: () => new ArchiveError({ message: 'Cannot acquire the archive lock' }),
        })

        if (result.exitCode !== 0) {
          return yield* new ArchiveError({
            message: 'Another archive operation is running, or its local lock is unavailable',
          })
        }

        return yield* work
      }),
    (file) =>
      Effect.tryPromise({
        try: () => file.close(),
        catch: () => new ArchiveError({ message: 'Could not close the archive lock descriptor' }),
      }).pipe(Effect.catch((error) => Effect.logWarning(error.message))),
  )
})
