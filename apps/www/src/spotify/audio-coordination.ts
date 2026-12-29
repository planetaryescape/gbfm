const mixPlaybackListeners = new Set<() => void>()

const spotifyBrowserPlaybackListeners = new Set<() => void>()

const appleBrowserPlaybackListeners = new Set<() => void>()

export const notifyMixPlaybackStarted = (): void => {
  for (const listener of mixPlaybackListeners) listener()
}

export const onMixPlaybackStarted = (listener: () => void): (() => void) => {
  mixPlaybackListeners.add(listener)

  return () => {
    mixPlaybackListeners.delete(listener)
  }
}

export const notifySpotifyBrowserPlaybackStarted = (): void => {
  for (const listener of spotifyBrowserPlaybackListeners) listener()
}

export const notifyAppleBrowserPlaybackStarted = (): void => {
  for (const listener of appleBrowserPlaybackListeners) listener()
}

export const onAppleBrowserPlaybackStarted = (listener: () => void): (() => void) => {
  appleBrowserPlaybackListeners.add(listener)

  return () => {
    appleBrowserPlaybackListeners.delete(listener)
  }
}

export const onSpotifyBrowserPlaybackStarted = (listener: () => void): (() => void) => {
  spotifyBrowserPlaybackListeners.add(listener)

  return () => {
    spotifyBrowserPlaybackListeners.delete(listener)
  }
}
