import { homedir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { Effect, FileSystem } from 'effect'

import { ArchiveError } from './config'
import { requireSuccess, runProcess } from './process'

export const agentLabel = 'fm.goosebumps.media-archive'

const repositoryRoot = fileURLToPath(new URL('../..', import.meta.url))

const xml = (value: string) =>
  value
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&apos;')

export const renderLaunchAgent = (
  template: string,
  values: {
    readonly bun: string
    readonly entrypoint: string
    readonly config: string
    readonly home: string
    readonly log: string
  },
) =>
  template.replace(/\{\{(bun|entrypoint|config|home|log)\}\}/g, (_, key: keyof typeof values) =>
    xml(values[key]),
  )

export const installAgent = Effect.fn('MediaArchive.installAgent')(function* (configPath: string) {
  if (process.platform !== 'darwin')
    return yield* new ArchiveError({ message: 'The Media Archive scheduler requires macOS' })
  const fs = yield* FileSystem.FileSystem
  const gitDirectory = yield* fs.stat(join(repositoryRoot, '.git'))

  if (gitDirectory.type !== 'Directory') {
    return yield* new ArchiveError({
      message: 'Install the scheduler from the permanent GBFM checkout, not a worktree',
    })
  }

  const uid = process.getuid?.()

  if (uid === undefined || uid === 0)
    return yield* new ArchiveError({ message: 'Cannot identify the macOS user session' })
  const domain = `gui/${uid}`
  const plistPath = join(homedir(), 'Library/LaunchAgents', `${agentLabel}.plist`)
  const log = join(dirname(configPath), 'scheduler.log')

  const template = yield* fs.readFileString(
    fileURLToPath(new URL('./launch-agent.plist', import.meta.url)),
  )

  const rendered = renderLaunchAgent(template, {
    bun: process.execPath,
    entrypoint: fileURLToPath(new URL('./cli.ts', import.meta.url)),
    config: configPath,
    home: homedir(),
    log,
  })

  const existing = yield* runProcess(['/bin/launchctl', 'print', `${domain}/${agentLabel}`], {
    operation: 'Inspect archive scheduler',
    capture: true,
    timeoutSeconds: 10,
  })

  if (existing.code === 0) {
    if (/\bpid = \d+/.test(existing.output)) {
      return yield* new ArchiveError({
        message: 'Archive scheduler is running; let it finish before reinstalling',
      })
    }

    yield* requireSuccess(['/bin/launchctl', 'bootout', `${domain}/${agentLabel}`], {
      operation: 'Unload previous archive scheduler',
      timeoutSeconds: 10,
    })
  }

  yield* fs.makeDirectory(dirname(plistPath), { recursive: true })
  yield* fs.makeDirectory(dirname(configPath), { recursive: true, mode: 0o700 })
  yield* fs.writeFileString(plistPath, rendered, { mode: 0o600 })
  yield* requireSuccess(['/usr/bin/plutil', '-lint', plistPath], {
    operation: 'Validate LaunchAgent',
    timeoutSeconds: 10,
  })
  yield* requireSuccess(['/bin/launchctl', 'bootstrap', domain, plistPath], {
    operation: 'Install archive scheduler',
    timeoutSeconds: 10,
  })

  return { label: agentLabel, plistPath, log }
})
