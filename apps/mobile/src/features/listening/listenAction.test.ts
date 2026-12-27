import { expect, test } from 'vitest'

import { listenLabel } from './listenAction'

const idle = { isCurrent: false, isPlaying: false, isLoading: false, position: 0 }

test.each([
  ['a mix never started', idle, 'Listen'],
  ['a mix left partway', { ...idle, position: 1900 }, 'Resume'],
  ['a position the player would not restore', { ...idle, position: 1 }, 'Listen'],
  ['another mix playing', { ...idle, isPlaying: true, position: 1900 }, 'Resume'],
  ['this mix playing', { ...idle, isCurrent: true, isPlaying: true, position: 40 }, 'Pause'],
  ['this mix paused', { ...idle, isCurrent: true, position: 40 }, 'Resume'],
])('%s', (_name, state, label) => {
  expect(listenLabel(state)).toBe(label)
})
