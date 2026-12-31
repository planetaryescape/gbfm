import { describe, expect, test } from 'bun:test'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { BunServices } from '@effect/platform-bun'
import { Effect, Schema } from 'effect'

import { ArchiveConfig, archiveRepository, readConfig } from './config'
import example from './config.example.json'
import { renderLaunchAgent } from './launch-agent'

const valid = { ...example, accountId: 'a'.repeat(32) }

describe('Media Archive configuration', () => {
  test('targets a dedicated private archive, not a website bucket', () => {
    const config = Schema.decodeUnknownSync(ArchiveConfig)(valid)
    expect(archiveRepository(config)).toBe(
      `s3:https://${'a'.repeat(32)}.r2.cloudflarestorage.com/gbfm-media-archive/restic`,
    )
    expect(config.source).toBe('~/goosebumps media')
  })

  test('rejects literal credentials, invalid accounts, relative paths, and invalid schedules', () => {
    for (const input of [
      { ...valid, accessKeyReference: 'literal-secret' },
      { ...valid, passwordReference: 'not-a-deadbolt-reference' },
      { ...valid, accountId: '../another-account' },
      { ...valid, source: 'relative/source' },
      { ...valid, backupIntervalSeconds: 0 },
      { ...valid, checkIntervalSeconds: -1 },
    ]) {
      expect(() => Schema.decodeUnknownSync(ArchiveConfig)(input)).toThrow()
    }
  })

  test('rejects an unsafe config file without exposing its invalid credential value', async () => {
    const root = await mkdtemp(join(tmpdir(), 'gbfm-archive-config-'))

    try {
      const path = join(root, 'config.json')
      await writeFile(
        path,
        JSON.stringify({ ...valid, secretKeyReference: 'fixture-value-that-must-not-leak' }),
      )

      const result = await Effect.runPromise(
        readConfig(path).pipe(Effect.result, Effect.provide(BunServices.layer)),
      )

      expect(result._tag).toBe('Failure')
      expect(JSON.stringify(result)).not.toContain('fixture-value-that-must-not-leak')
    } finally {
      await rm(root, { recursive: true })
    }
  })

  test('escapes plist values and uses argument arrays for paths with spaces', async () => {
    const template = await Bun.file(new URL('./launch-agent.plist', import.meta.url)).text()

    const plist = renderLaunchAgent(template, {
      bun: '/Applications/Bun & Tools/bun',
      entrypoint: '/source/gbfm/scripts/media-archive/cli.ts',
      config: '/Users/test/Library/Application Support/config.json',
      home: '/Users/test',
      log: '/Users/test/Library/Logs/Media Archive.log',
    })

    expect(plist).toContain('/Applications/Bun &amp; Tools/bun')
    expect(plist).toContain('<integer>3600</integer>')
    expect(plist).toContain('<string>scheduled</string>')
    expect(plist).not.toContain('{{')
    expect(plist).not.toContain('KeepAlive')
    expect(plist).not.toContain('RESTIC_PASSWORD')

    if (process.platform === 'darwin') {
      const checked = Bun.spawnSync(['/usr/bin/plutil', '-lint', '-'], { stdin: new Blob([plist]) })
      expect(checked.exitCode).toBe(0)
    }
  })
})
