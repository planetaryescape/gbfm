import { afterEach, describe, expect, test } from 'bun:test'
import { chmod, mkdtemp, mkdir, readFile, realpath, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BunServices } from '@effect/platform-bun'
import { Effect, Layer, Redacted } from 'effect'

import { readState, restoreArchive, runArchive } from './archive'
import { Restic, resticLayer } from './restic'

const restic = Bun.which('restic')

const temporary: Array<string> = []

afterEach(async () => {
  await Promise.all(temporary.splice(0).map((path) => rm(path, { recursive: true, force: true })))
})

async function fixture() {
  if (!restic) throw new Error('Install Restic to run the Media Archive integration tests')
  const root = await realpath(await mkdtemp(join(tmpdir(), 'gbfm-media-archive-')))
  temporary.push(root)
  const source = join(root, 'goosebumps media')
  await mkdir(source)
  await writeFile(join(source, 'original.txt'), 'An irreplaceable original, fixture data only.')
  const repository = join(root, 'repository')
  const hostname = 'archive-test'
  const identity = JSON.stringify({ repository, source, hostname })

  const layer = resticLayer({
    command: [restic],
    environment: {
      RESTIC_PASSWORD: Redacted.make('disposable-test-password'),
      RESTIC_CACHE_DIR: join(root, 'cache'),
    },
    repository,
    source,
    hostname,
  }).pipe(Layer.provideMerge(BunServices.layer))

  const run = <A, E>(effect: Effect.Effect<A, E, Restic | BunServices.BunServices>) =>
    Effect.runPromise(effect.pipe(Effect.provide(layer)))

  const options = {
    source,
    identity,
    statePath: join(root, 'state.json'),
    backupIntervalSeconds: 86400,
    checkIntervalSeconds: 604800,
    force: false,
  }

  await run(
    Effect.gen(function* () {
      yield* (yield* Restic).initialize
    }),
  )

  return { root, source, run, options }
}

describe('Media Archive with a real local Restic repository', () => {
  test('backs up, checks integrity, and skips a fresh scheduled run', async () => {
    const { run, options } = await fixture()
    const first = await run(runArchive(options))
    expect(first.outcome).toBe('complete')
    expect(first.state.lastBackup?.id).toHaveLength(64)
    expect(first.state.lastCheck).not.toBeNull()
    const second = await run(runArchive(options))
    expect(second.outcome).toBe('not-due')
    expect(second.state.lastBackup).toEqual(first.state.lastBackup)

    const snapshots = await run(
      Effect.gen(function* () {
        return yield* (yield* Restic).snapshots
      }),
    )

    expect(snapshots).toHaveLength(1)
  }, 30000)

  test('recovers a successful remote snapshot after the local checkpoint is lost', async () => {
    const { run, options } = await fixture()
    const first = await run(runArchive(options))
    await rm(options.statePath)
    const recovered = await run(runArchive(options))
    expect(recovered.state.lastBackup).toEqual(first.state.lastBackup)

    const snapshots = await run(
      Effect.gen(function* () {
        return yield* (yield* Restic).snapshots
      }),
    )

    expect(snapshots).toHaveLength(1)
  }, 30000)

  test('retains deleted originals and restores them into a separate verified directory', async () => {
    const { run, options, source, root } = await fixture()
    const first = await run(runArchive(options))
    const snapshot = first.state.lastBackup?.id

    if (!snapshot) throw new Error('Expected a successful snapshot')
    await rm(join(source, 'original.txt'))
    await writeFile(join(source, 'new.txt'), 'A later revision.')
    await run(runArchive({ ...options, force: true }))
    const target = join(root, 'restored copy')
    await run(restoreArchive(source, snapshot, target))
    expect(await readFile(join(target, source, 'original.txt'), 'utf8')).toBe(
      'An irreplaceable original, fixture data only.',
    )
    expect(await readFile(join(source, 'new.txt'), 'utf8')).toBe('A later revision.')
    await run(
      Effect.gen(function* () {
        yield* (yield* Restic).check(true)
      }),
    )

    const snapshots = await run(
      Effect.gen(function* () {
        return yield* (yield* Restic).snapshots
      }),
    )

    expect(snapshots).toHaveLength(2)
  }, 30000)

  test('refuses a missing source without claiming success', async () => {
    const { run, options, source } = await fixture()
    await rm(source, { recursive: true })
    expect((await run(runArchive(options).pipe(Effect.result)))._tag).toBe('Failure')
    const state = await run(readState(options.statePath, options.identity))
    expect(state.lastBackup).toBeNull()
    expect(state.failures).toBe(1)
  }, 30000)

  test.skipIf(process.getuid?.() === 0)(
    'does not reuse a partial snapshot as a completed backup',
    async () => {
      const { run, options, source } = await fixture()
      const unreadable = join(source, 'unreadable.txt')
      await writeFile(unreadable, 'A fixture that cannot be read by Restic.')
      await chmod(unreadable, 0)
      const failed = await run(runArchive(options).pipe(Effect.result))

      expect(failed._tag).toBe('Failure')
      expect(
        await run(
          Effect.gen(function* () {
            return yield* (yield* Restic).latest
          }),
        ),
      ).toBeNull()
      await chmod(unreadable, 0o600)
      const recovered = await run(runArchive(options))

      expect(recovered.state.lastBackup).not.toBeNull()
      expect(recovered.state.failures).toBe(0)
    },
    30000,
  )

  test('refuses empty sources and preserves a previous success after a later failure', async () => {
    const { run, options, source } = await fixture()
    const first = await run(runArchive(options))
    await rm(join(source, 'original.txt'))
    expect(await run(runArchive({ ...options, force: true }).pipe(Effect.result))).toMatchObject({
      failure: { message: expect.stringContaining('empty') },
    })
    const state = await run(readState(options.statePath, options.identity))
    expect(state.lastBackup).toEqual(first.state.lastBackup)
    expect(state.failures).toBe(1)
  }, 30000)

  test('refuses restore over existing files or anywhere overlapping the canonical source', async () => {
    const { run, options, root, source } = await fixture()
    const first = await run(runArchive(options))
    const snapshot = first.state.lastBackup?.id

    if (!snapshot) throw new Error('Expected a snapshot')

    for (const target of [source, root, join(source, 'restore')]) {
      expect(await run(restoreArchive(source, snapshot, target).pipe(Effect.result))).toMatchObject(
        {
          failure: { message: expect.stringContaining('new directory') },
        },
      )
    }

    expect(await readFile(join(source, 'original.txt'), 'utf8')).toContain('irreplaceable')
  }, 30000)

  test('rejects corrupt state and state belonging to another source', async () => {
    const { run, options } = await fixture()
    await writeFile(options.statePath, 'not JSON')
    expect(
      await run(readState(options.statePath, options.identity).pipe(Effect.result)),
    ).toMatchObject({
      failure: { message: expect.stringContaining('Cannot read archive state') },
    })
    await rm(options.statePath)
    await run(runArchive(options))
    expect(
      await run(readState(options.statePath, 'another-source').pipe(Effect.result)),
    ).toMatchObject({
      failure: { message: expect.stringContaining('configuration changed') },
    })
  }, 30000)
})
