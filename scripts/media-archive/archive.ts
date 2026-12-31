import { dirname, join, relative } from 'node:path'

import { Clock, Effect, FileSystem, Schema } from 'effect'

import { ArchiveError } from './config'
import { Restic } from './restic'

const Timestamp = Schema.Number.check(Schema.isGreaterThanOrEqualTo(0), Schema.isFinite())

const State = Schema.Struct({
  identity: Schema.String,
  lastBackup: Schema.NullOr(
    Schema.Struct({
      id: Schema.String.check(Schema.isPattern(/^[a-f0-9]{64}$/)),
      time: Timestamp,
    }),
  ),
  lastCheck: Schema.NullOr(Timestamp),
  lastAttempt: Schema.NullOr(Timestamp),
  failures: Schema.Int.check(Schema.isGreaterThanOrEqualTo(0)),
  lastError: Schema.NullOr(Schema.String),
})

export type State = typeof State.Type

export const readState = Effect.fn('MediaArchive.readState')(function* (
  path: string,
  identity: string,
) {
  const fs = yield* FileSystem.FileSystem

  if (!(yield* fs.exists(path))) {
    return State.make({
      identity,
      lastBackup: null,
      lastCheck: null,
      lastAttempt: null,
      failures: 0,
      lastError: null,
    })
  }

  const state = yield* fs.readFileString(path).pipe(
    Effect.flatMap(Schema.decodeUnknownEffect(Schema.fromJsonString(State))),
    Effect.mapError(
      () => new ArchiveError({ message: 'Cannot read archive state; inspect it before retrying' }),
    ),
  )

  if (state.identity !== identity) {
    return yield* new ArchiveError({
      message: 'Archive configuration changed; use a separate config directory for another archive',
    })
  }

  return state
})

const saveState = Effect.fn('MediaArchive.saveState')(function* (path: string, state: State) {
  const fs = yield* FileSystem.FileSystem
  const temporary = `${path}.tmp`
  yield* fs.makeDirectory(dirname(path), { recursive: true, mode: 0o700 })
  yield* fs.writeFileString(temporary, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 })
  yield* fs.rename(temporary, path)
})

export const inspectSource = Effect.fn('MediaArchive.inspectSource')(function* (source: string) {
  const fs = yield* FileSystem.FileSystem
  const info = yield* fs.stat(source)

  if (info.type !== 'Directory' || (yield* fs.realPath(source)) !== source) {
    return yield* new ArchiveError({
      message: 'Media source must be the configured, non-redirected directory',
    })
  }

  const entries = yield* fs.readDirectory(source)

  if (!entries.some((entry) => entry !== '.DS_Store')) {
    return yield* new ArchiveError({
      message: 'Media source is empty; refusing to record a backup',
    })
  }

  return source
})

export const runArchive = Effect.fn('MediaArchive.run')(function* (options: {
  readonly source: string
  readonly identity: string
  readonly statePath: string
  readonly backupIntervalSeconds: number
  readonly checkIntervalSeconds: number
  readonly force: boolean
}) {
  const restic = yield* Restic
  const now = yield* Clock.currentTimeMillis
  let state = yield* readState(options.statePath, options.identity)

  const backupDue =
    options.force ||
    !state.lastBackup ||
    now < state.lastBackup.time ||
    now - state.lastBackup.time >= options.backupIntervalSeconds * 1000

  const checkDue =
    state.lastCheck === null ||
    now < state.lastCheck ||
    now - state.lastCheck >= options.checkIntervalSeconds * 1000

  if (!backupDue && !checkDue) return { outcome: 'not-due', state, durationMs: 0 }

  const work = Effect.gen(function* () {
    yield* inspectSource(options.source)

    state = { ...state, lastAttempt: now }
    yield* saveState(options.statePath, state)

    if (backupDue) {
      const existing = yield* restic.latest

      const recent =
        existing &&
        Date.parse(existing.time) <= now &&
        now - Date.parse(existing.time) < options.backupIntervalSeconds * 1000

      const snapshot = !options.force && recent ? existing : yield* restic.backup
      state = { ...state, lastBackup: { id: snapshot.id, time: Date.parse(snapshot.time) } }
      yield* saveState(options.statePath, state)
    }

    if (checkDue) {
      yield* restic.check(false)
      state = { ...state, lastCheck: yield* Clock.currentTimeMillis }
    }

    state = { ...state, failures: 0, lastError: null }
    yield* saveState(options.statePath, state)

    return { outcome: 'complete', state, durationMs: (yield* Clock.currentTimeMillis) - now }
  })

  return yield* work.pipe(
    Effect.mapError((error) =>
      error instanceof ArchiveError
        ? error
        : new ArchiveError({ message: 'Archive filesystem operation failed' }),
    ),
    Effect.catchTag('ArchiveError', (error) =>
      saveState(options.statePath, {
        ...state,
        lastAttempt: now,
        failures: state.failures + 1,
        lastError: error.message,
      }).pipe(Effect.andThen(Effect.fail(error))),
    ),
  )
})

export const restoreArchive = Effect.fn('MediaArchive.restore')(function* (
  source: string,
  snapshot: string,
  target: string,
) {
  const fs = yield* FileSystem.FileSystem
  const restic = yield* Restic
  const parent = yield* fs.realPath(dirname(target))

  if (parent !== dirname(target)) {
    return yield* new ArchiveError({
      message: 'Restore target parent must not be redirected by a symlink',
    })
  }

  const inside = (root: string, path: string) => {
    const part = relative(root, path)

    return part === '' || (part !== '..' && !part.startsWith('../') && !part.startsWith('/'))
  }

  if (inside(source, target) || inside(target, source) || (yield* fs.exists(target))) {
    return yield* new ArchiveError({
      message: 'Restore requires a new directory separate from the media source',
    })
  }

  yield* fs.makeDirectory(target, { mode: 0o700 })
  yield* restic.restore(snapshot, target)

  return { target, snapshot }
})

export const statePathFor = (configPath: string) => join(dirname(configPath), 'state.json')
