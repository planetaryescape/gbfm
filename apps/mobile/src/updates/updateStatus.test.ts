import { describe, expect, it } from 'vitest'

import { runningUpdateLabel, updateStatus } from './updateStatus'

const idle = {
  isUpdatePending: false,
  isChecking: false,
  isDownloading: false,
  isRestarting: false,
}

describe('updateStatus', () => {
  it('offers a check when idle and reports the latest version after one', () => {
    expect(updateStatus(idle).action).toBe('check')
    expect(updateStatus({ ...idle, lastCheckForUpdateTimeSinceRestart: new Date(0) }).detail).toBe(
      'You have the latest version.',
    )
  })

  it('blocks repeat taps while work is running', () => {
    expect(updateStatus({ ...idle, isChecking: true }).action).toBeNull()
    expect(updateStatus({ ...idle, isDownloading: true }).action).toBeNull()
    expect(updateStatus({ ...idle, isUpdatePending: true, isRestarting: true }).action).toBeNull()
  })

  it('keeps a downloaded update installable after a later check fails', () => {
    expect(
      updateStatus({ ...idle, isUpdatePending: true, checkError: new Error('offline') }).action,
    ).toBe('restart')
  })

  it('offers a retry after a failure', () => {
    expect(updateStatus({ ...idle, downloadError: new Error('offline') })).toMatchObject({
      action: 'check',
      title: 'Try again',
    })
  })
})

describe('runningUpdateLabel', () => {
  it('distinguishes built-in code from an over-the-air update', () => {
    const updateId = '01a29f76-d1e7-7f9c-aa3d-03408b4ff315'

    expect(runningUpdateLabel({ isEmbeddedLaunch: true, updateId })).toBe('Built in')
    expect(runningUpdateLabel({ isEmbeddedLaunch: false, updateId })).toBe('03408b4ff315')
  })
})
