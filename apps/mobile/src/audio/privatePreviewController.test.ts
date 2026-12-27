import { Redacted } from 'effect'
import { expect, test } from 'vitest'

import { PrivatePreviewController } from './privatePreviewController'

type ScheduledTask = { task: (() => void) | null }

const mediaUrl = 'https://cdn.example.test/user-content/private/owner/audio/silent.mp3'

const status = (currentTime = 0) => ({
  generation: 'fixture-generation',
  isLoaded: true,
  playing: false,
  didJustFinish: false,
  currentTime,
  duration: 30,
  isBuffering: false,
  error: null,
})

const input = {
  apiUrl: 'https://api.example.test',
  mediaUrl,
  origin: 'https://goosebumps.fm',
  token: Redacted.make('fixture-token'),
}

test('renews without replacing the player and supports seeking after renewal', async () => {
  const events: Array<string> = []
  let now = 1_000
  const scheduled: ScheduledTask = { task: null }
  let releaseInstall: (() => void) | undefined

  const installedAgain = new Promise<void>((resolve) => {
    releaseInstall = resolve
  })

  let installs = 0

  const native = {
    begin: async () => 'fixture-generation',
    grant: async () =>
      JSON.stringify({
        sessionUrl: 'https://cdn.example.test/preview-session',
        grant: 'fixture-grant',
        expiresAt: now + 300_000,
      }),
    install: async () => {
      events.push('install')
      installs++

      if (installs === 2) releaseInstall?.()
    },
    prepare: async () => {
      events.push('prepare')
    },
    play: async () => {
      events.push('play')
    },
    pause: async () => {},
    volume: async () => {},
    seek: async (_generation: string, seconds: number) => {
      events.push(`seek:${seconds}`)

      return status(seconds)
    },
    clear: async () => {
      events.push('clear')
    },
  }

  const controller = new PrivatePreviewController(native, () => {}, {
    now: () => now,
    schedule: (task) => {
      scheduled.task = task

      return () => {
        scheduled.task = null
      }
    },
  })

  await controller.open(input)
  await controller.play()
  now += 120_000
  expect(scheduled.task).not.toBeNull()
  const trigger = scheduled.task

  if (trigger) trigger()
  await installedAgain
  await controller.seek(15)
  await controller.close()
  expect(events).toEqual(['install', 'prepare', 'play', 'install', 'seek:15', 'clear'])
})

test('sign-out cancels a pending grant and ignores its delayed result', async () => {
  const events: Array<string> = []
  let releaseGrant: ((response: string) => void) | undefined
  let grantStarted: (() => void) | undefined

  const started = new Promise<void>((resolve) => {
    grantStarted = resolve
  })

  const native = {
    begin: async () => 'fixture-generation',
    grant: async () => {
      grantStarted?.()

      return new Promise<string>((resolve) => {
        releaseGrant = resolve
      })
    },
    install: async () => {
      events.push('install')
    },
    prepare: async () => {
      events.push('prepare')
    },
    play: async () => {},
    pause: async () => {},
    volume: async () => {},
    seek: async () => status(),
    clear: async () => {
      events.push('clear')
    },
  }

  const controller = new PrivatePreviewController(native, () => {}, {
    now: () => 1_000,
    schedule: () => () => {},
  })

  const opening = controller.open(input)
  await started
  await controller.close()
  releaseGrant?.(
    JSON.stringify({
      sessionUrl: 'https://cdn.example.test/preview-session',
      grant: 'fixture-grant',
      expiresAt: 301_000,
    }),
  )
  await opening
  expect(events).toEqual(['clear'])
})

test('grant denial clears the native session without exposing the credential', async () => {
  const events: Array<string> = []

  const native = {
    begin: async () => 'fixture-generation',
    grant: async () => {
      throw new Error('fixture-token')
    },
    install: async () => {},
    prepare: async () => {},
    play: async () => {},
    pause: async () => {},
    volume: async () => {},
    seek: async () => status(),
    clear: async () => {
      events.push('clear')
    },
  }

  const controller = new PrivatePreviewController(native, () => {})
  await expect(controller.open(input)).rejects.not.toThrow('fixture-token')
  expect(events).toEqual(['clear'])
})
