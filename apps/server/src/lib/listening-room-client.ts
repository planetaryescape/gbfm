export const listeningRoomScopes = ['reminders:read', 'reminders:write', 'offline_access'] as const

export const listeningRoomName = 'Guidefari Listening Room'

export const listeningClientReference = 'gbfm-listening-room'

export const listeningRoomClientId = () => {
  const configured = process.env.LISTENING_ROOM_CLIENT_ID

  return configured && /^[A-Za-z0-9_-]{16,128}$/.test(configured) ? configured : undefined
}

export const isListeningRoomClient = (clientId: string): boolean =>
  listeningRoomClientId() === clientId

export const listeningRoomCallback = (production: boolean) => {
  if (production) return 'https://music.guidefari.com/api/auth/gbfm/callback'

  const configured = process.env.LISTENING_ROOM_CALLBACK
  const url = configured === undefined ? null : URL.parse(configured)

  if (
    url?.protocol !== 'https:' ||
    url.pathname !== '/api/auth/gbfm/callback' ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.hostname === 'music.guidefari.com' ||
    url.href !== configured
  )
    return undefined

  return url.href
}
