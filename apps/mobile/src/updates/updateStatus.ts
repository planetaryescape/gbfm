export type UpdateSnapshot = {
  readonly isUpdatePending: boolean
  readonly isChecking: boolean
  readonly isDownloading: boolean
  readonly isRestarting: boolean
  readonly checkError?: Error
  readonly downloadError?: Error
  readonly lastCheckForUpdateTimeSinceRestart?: Date
}

export type UpdateStatus = {
  readonly action: 'check' | 'restart' | null
  readonly title: string
  readonly detail: string
}

export const updateStatus = (snapshot: UpdateSnapshot): UpdateStatus => {
  if (snapshot.isRestarting)
    return { action: null, title: 'Restarting', detail: 'Applying the update.' }

  if (snapshot.isUpdatePending)
    return {
      action: 'restart',
      title: 'Restart to update',
      detail: 'A new version is ready. Restarting stops playback.',
    }

  if (snapshot.isDownloading)
    return { action: null, title: 'Downloading update', detail: 'You can keep listening.' }

  if (snapshot.isChecking)
    return { action: null, title: 'Checking for updates', detail: 'This only takes a moment.' }

  if (snapshot.checkError || snapshot.downloadError)
    return {
      action: 'check',
      title: 'Try again',
      detail: 'Could not get the latest version. Check your connection.',
    }

  return {
    action: 'check',
    title: 'Check for updates',
    detail: snapshot.lastCheckForUpdateTimeSinceRestart
      ? 'You have the latest version.'
      : 'Updates also download when the app opens.',
  }
}

export const runningUpdateLabel = (running: {
  readonly isEmbeddedLaunch: boolean
  readonly updateId?: string
}) =>
  running.isEmbeddedLaunch || !running.updateId
    ? 'Built in'
    : (running.updateId.split('-').at(-1) ?? '')
