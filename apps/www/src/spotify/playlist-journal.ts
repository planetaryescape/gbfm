export type PlaylistJournalStorage = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>

export type PlaylistWriteJournalState = 'clear' | 'blocked' | 'unavailable'

export const browserPlaylistJournalStorage = (): PlaylistJournalStorage | null => {
  try {
    return globalThis.localStorage ?? null
  } catch {
    return null
  }
}

export const playlistWriteJournalKey = (accountId: string, playlistId: string) =>
  `gbfm:spotify:playlist-write:${encodeURIComponent(accountId)}:${encodeURIComponent(playlistId)}`

export const playlistWriteJournalState = (
  storage: PlaylistJournalStorage | null,
  accountId: string,
  playlistId: string,
): PlaylistWriteJournalState => {
  if (!storage) return 'unavailable'

  try {
    return storage.getItem(playlistWriteJournalKey(accountId, playlistId)) === null
      ? 'clear'
      : 'blocked'
  } catch {
    return 'unavailable'
  }
}

export const recordPlaylistWriteIntent = (
  storage: PlaylistJournalStorage | null,
  input: {
    readonly accountId: string
    readonly playlistId: string
    readonly uris: ReadonlyArray<string>
  },
): boolean => {
  if (!storage) return false

  try {
    storage.setItem(
      playlistWriteJournalKey(input.accountId, input.playlistId),
      JSON.stringify({
        version: 1,
        accountId: input.accountId,
        playlistId: input.playlistId,
        uris: [...new Set(input.uris)],
      }),
    )

    return storage.getItem(playlistWriteJournalKey(input.accountId, input.playlistId)) !== null
  } catch {
    return false
  }
}

export const clearPlaylistWriteIntent = (
  storage: PlaylistJournalStorage | null,
  accountId: string,
  playlistId: string,
): boolean => {
  if (!storage) return false

  try {
    storage.removeItem(playlistWriteJournalKey(accountId, playlistId))

    return storage.getItem(playlistWriteJournalKey(accountId, playlistId)) === null
  } catch {
    return false
  }
}
