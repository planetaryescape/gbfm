import * as SecureStore from 'expo-secure-store'

import { spotifyTokenStorage } from './tokenStorage'

const SECURE_STORE_KEY = 'gbfm_spotify_tokens'

const PREFERRED_DEVICE_STORE_KEY = 'gbfm_spotify_preferred_device'

const makeMemoryStorage = (): Storage => {
  const store = new Map<string, string>()

  return {
    get length() {
      return store.size
    },
    clear: () => store.clear(),
    getItem: (key) => store.get(key) ?? null,
    key: (index) => Array.from(store.keys())[index] ?? null,
    removeItem: (key) => {
      store.delete(key)
    },
    setItem: (key, value) => {
      store.set(key, value)
    },
  }
}

const memorySessionStorage = makeMemoryStorage()

const tokens = spotifyTokenStorage({
  read: () => SecureStore.getItemAsync(SECURE_STORE_KEY),
  write: (value) => SecureStore.setItemAsync(SECURE_STORE_KEY, value),
  remove: () => SecureStore.deleteItemAsync(SECURE_STORE_KEY),
})

let preferredDeviceId: string | null = null

export const getPreferredSpotifyDeviceId = (): string | null => preferredDeviceId

export const setPreferredSpotifyDeviceId = async (deviceId: string | null): Promise<void> => {
  const normalized = deviceId?.trim() || null
  preferredDeviceId = normalized

  try {
    if (normalized) {
      await SecureStore.setItemAsync(PREFERRED_DEVICE_STORE_KEY, normalized)
    } else {
      await SecureStore.deleteItemAsync(PREFERRED_DEVICE_STORE_KEY)
    }
  } catch {
    /* keep in-memory preference if SecureStore is unavailable */
  }
}

export const hydrateSpotifyTokensFromSecureStore = async (): Promise<void> => {
  await Promise.all([
    tokens.hydrate(),
    SecureStore.getItemAsync(PREFERRED_DEVICE_STORE_KEY)
      .then((stored) => {
        preferredDeviceId = stored?.trim() || null
      })
      .catch(() => {
        preferredDeviceId = null
      }),
  ])
}

export const guardSpotifyTokenWrites = tokens.guardWrites

export const invalidateSpotifyTokens = () => {
  preferredDeviceId = null
  void SecureStore.deleteItemAsync(PREFERRED_DEVICE_STORE_KEY).catch(() => {})
  tokens.invalidate()
}

export const spotifyLocalStorage = tokens.storage

export const spotifySessionStorage: Storage = memorySessionStorage

export const spotifyHistoryStub: History = {
  length: 0,
  scrollRestoration: 'auto',
  state: null,
  back: () => {},
  forward: () => {},
  go: () => {},
  pushState: () => {},
  replaceState: () => {},
}
