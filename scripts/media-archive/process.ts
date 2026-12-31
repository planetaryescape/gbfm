import { homedir } from 'node:os'

import { Effect, Redacted, Stream } from 'effect'
import { ChildProcess, ChildProcessSpawner } from 'effect/process'

import { ArchiveError } from './config'

export type ProcessEnvironment = Readonly<Record<string, string | Redacted.Redacted>>

export const runProcess = Effect.fn('MediaArchive.runProcess')(function* (
  command: readonly [string, ...Array<string>],
  options: {
    readonly operation: string
    readonly environment?: ProcessEnvironment
    readonly capture?: boolean
    readonly timeoutSeconds?: number
  },
) {
  const spawner = yield* ChildProcessSpawner.ChildProcessSpawner

  return yield* Effect.scoped(
    Effect.gen(function* () {
      const process = yield* spawner.spawn(
        ChildProcess.make(command[0], command.slice(1), {
          env: {
            HOME: homedir(),
            PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
            ...Object.fromEntries(
              Object.entries(options.environment ?? {}).map(([key, value]) => [
                key,
                Redacted.isRedacted(value) ? Redacted.value(value) : value,
              ]),
            ),
          },
          extendEnv: false,
          stdin: 'ignore',
          stdout: options.capture ? 'pipe' : 'ignore',
          stderr: 'ignore',
        }),
      )

      const [code, output] = yield* Effect.all(
        [
          process.exitCode,
          options.capture
            ? process.stdout.pipe(
                Stream.decodeText(),
                Stream.runFoldEffect(
                  () => '',
                  (text, chunk) =>
                    text.length + chunk.length <= 2097152
                      ? Effect.succeed(text + chunk)
                      : Effect.fail(
                          new ArchiveError({
                            message: 'Archive command output exceeded its metadata limit',
                          }),
                        ),
                ),
              )
            : Effect.succeed(''),
        ],
        { concurrency: 2 },
      )

      return { code: Number(code), output }
    }),
  ).pipe(
    Effect.timeout((options.timeoutSeconds ?? 43200) * 1000),
    Effect.mapError(
      () =>
        new ArchiveError({
          message: `${options.operation} could not complete; no success recorded`,
        }),
    ),
  )
})

export const requireSuccess = Effect.fn('MediaArchive.requireSuccess')(function* (
  command: readonly [string, ...Array<string>],
  options: Parameters<typeof runProcess>[1],
) {
  const result = yield* runProcess(command, options)

  if (result.code !== 0) {
    return yield* new ArchiveError({
      message: `${options.operation} exited ${result.code}; no success recorded`,
    })
  }

  return result.output
})
