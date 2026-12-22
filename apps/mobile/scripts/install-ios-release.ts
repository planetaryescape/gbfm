import { execFileSync, spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { nativeSentryConfig } from '../plugins/with-sentry-native-privacy.js'

const device = process.argv[2]

if (!device) throw new Error('Usage: bun run device:release <device UDID>')

const git = (...args: ReadonlyArray<string>) =>
  execFileSync('git', [...args], { encoding: 'utf8' }).trim()

if (git('status', '--porcelain', '--untracked-files=no'))
  throw new Error('Commit or discard tracked changes first: the release names an exact commit.')

const release = `gbfm-mobile@${git('rev-parse', 'HEAD')}`

const env = {
  ...process.env,
  EXPO_PUBLIC_SENTRY_RELEASE: release,
  SENTRY_RELEASE: release,
  SENTRY_DISABLE_AUTO_UPLOAD: 'true',
}

if (!nativeSentryConfig(env).GBFMSentryEnabled)
  throw new Error('Telemetry would be disabled. Check the EAS production environment variables.')

if (!process.env.EXPO_PUBLIC_SPOTIFY_CLIENT_ID)
  throw new Error('EXPO_PUBLIC_SPOTIFY_CLIENT_ID is missing from the EAS production environment.')

const run = (command: string, ...args: ReadonlyArray<string>) => {
  const { status } = spawnSync(command, [...args], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    env,
    stdio: ['ignore', 'inherit', 'inherit'],
  })

  if (status !== 0) process.exit(status ?? 1)
}

run('bunx', 'expo', 'prebuild', '--platform', 'ios')
run('bunx', 'expo', 'run:ios', '--device', device, '--configuration', 'Release', '--no-bundler')
console.log(`Installed ${release}`)
