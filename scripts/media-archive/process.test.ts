import { afterEach, describe, expect, test } from 'bun:test'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BunServices } from '@effect/platform-bun'
import { Effect } from 'effect'

import { withArchiveLock } from './lock'
import { requireSuccess, runProcess } from './process'

const run = <A, E>(effect: Effect.Effect<A, E, BunServices.BunServices>) =>
  Effect.runPromise(effect.pipe(Effect.provide(BunServices.layer)))

const temporary: Array<string> = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

describe('Media Archive process boundaries', () => {
  test('returns a safe error without exposing command output', async () => {
    const outcome = await run(
      requireSuccess(['/bin/sh', '-c', 'echo fixture-secret >&2; exit 3'], {
        operation: 'Fixture backup',
      }).pipe(Effect.result),
    )

    expect(outcome).toMatchObject({
      failure: { message: 'Fixture backup exited 3; no success recorded' },
    })
    expect(JSON.stringify(outcome)).not.toContain('fixture-secret')
  })

  test('times out and reaps the owned child', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gbfm-media-process-'))
    temporary.push(root)
    const pidPath = join(root, 'pid')

    const outcome = await run(
      runProcess(['/bin/sh', '-c', 'echo $$ > "$1"; exec /bin/sleep 30', 'fixture', pidPath], {
        operation: 'Timeout fixture',
        timeoutSeconds: 1,
      }).pipe(Effect.result),
    )

    expect(outcome._tag).toBe('Failure')
    const pid = Number((await readFile(pidPath, 'utf8')).trim())
    expect(() => process.kill(pid, 0)).toThrow()
  }, 10000)

  test('bounds captured metadata instead of buffering unbounded output', async () => {
    const result = await run(
      runProcess(['/usr/bin/yes', 'metadata'], {
        operation: 'Oversized metadata fixture',
        capture: true,
        timeoutSeconds: 5,
      }).pipe(Effect.result),
    )

    expect(result._tag).toBe('Failure')
  }, 10000)
})

describe.skipIf(process.platform !== 'darwin')('macOS archive locking', () => {
  test('refuses overlap and releases kernel locks without deleting the lock file', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gbfm-media-lock-'))
    temporary.push(root)
    const lock = join(root, 'operation.lock')
    await run(
      withArchiveLock(
        lock,
        Effect.gen(function* () {
          const nested = yield* withArchiveLock(lock, Effect.void).pipe(Effect.result)
          expect(nested._tag).toBe('Failure')
        }),
      ),
    )
    expect(await Bun.file(lock).exists()).toBe(true)
    await writeFile(lock, 'A leftover file is not a held kernel lock.')
    expect(await run(withArchiveLock(lock, Effect.succeed('recovered')))).toBe('recovered')
  })
})
