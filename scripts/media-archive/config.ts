import { homedir } from 'node:os'
import { isAbsolute, join, resolve } from 'node:path'

import { Effect, FileSystem, Schema } from 'effect'

export const archiveBucketName = 'gbfm-media-archive'

export const archiveTag = 'gbfm-media-archive'

export const archiveDirectory = join(homedir(), 'Library/Application Support/GBFM/Media Archive')

export const defaultConfigPath = join(archiveDirectory, 'config.json')

const Path = Schema.String.check(
  Schema.makeFilter((value) => isAbsolute(value) || value.startsWith('~/')),
)

const Reference = Schema.String.check(Schema.isPattern(/^deadbolt:\/\/[^/\r\n]+\/[^\r\n]+$/))

const Seconds = Schema.Int.check(Schema.isBetween({ minimum: 60, maximum: 604800 }))

export const ArchiveConfig = Schema.Struct({
  accountId: Schema.String.check(Schema.isPattern(/^[a-f0-9]{32}$/)),
  source: Path,
  hostname: Schema.NonEmptyString,
  resticPath: Path,
  deadboltPath: Path,
  accessKeyReference: Reference,
  secretKeyReference: Reference,
  passwordReference: Reference,
  backupIntervalSeconds: Seconds,
  checkIntervalSeconds: Seconds,
  notifications: Schema.Boolean,
})

export type ArchiveConfig = typeof ArchiveConfig.Type

export class ArchiveError extends Schema.TaggedError<
  ArchiveError,
  { readonly brand: unique symbol }
>()('ArchiveError', {
  message: Schema.String,
}) {}

export const expandPath = (path: string) =>
  resolve(path.startsWith('~/') ? join(homedir(), path.slice(2)) : path)

export const archiveRepository = (config: ArchiveConfig) =>
  `s3:https://${config.accountId}.r2.cloudflarestorage.com/${archiveBucketName}/restic`

export const readConfig = Effect.fn('MediaArchive.readConfig')(function* (path: string) {
  const fs = yield* FileSystem.FileSystem

  const text = yield* fs
    .readFileString(path)
    .pipe(Effect.mapError(() => new ArchiveError({ message: 'Cannot read Media Archive config' })))

  const config = yield* Schema.decodeUnknownEffect(Schema.fromJsonString(ArchiveConfig), {
    onExcessProperty: 'error',
  })(text).pipe(
    Effect.mapError(
      () => new ArchiveError({ message: 'Invalid Media Archive config; see config.example.json' }),
    ),
  )

  return {
    ...config,
    source: expandPath(config.source),
    resticPath: expandPath(config.resticPath),
    deadboltPath: expandPath(config.deadboltPath),
  }
})
