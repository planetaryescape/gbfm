import { File, Paths } from 'expo-file-system'
import { Platform } from 'react-native'

import { registerDiskCacheStorage } from './diskCache'

const sanitizeKey = (key: string) => key.replace(/[^a-zA-Z0-9._-]/g, '_')

let installed = false

export const installNativeDiskCache = (): void => {
  if (installed || Platform.OS === 'web') return
  installed = true

  registerDiskCacheStorage({
    readSync: (key) => {
      try {
        const file = new File(Paths.cache, `gbfm-cache-${sanitizeKey(key)}.json`)

        return file.exists ? file.textSync() : null
      } catch {
        return null
      }
    },
    writeSync: (key, value) => {
      try {
        new File(Paths.cache, `gbfm-cache-${sanitizeKey(key)}.json`).writeSync(value)
      } catch {
        /* ignore cache write failure */
      }
    },
    removeSync: (key) => {
      try {
        const file = new File(Paths.cache, `gbfm-cache-${sanitizeKey(key)}.json`)

        if (file.exists) file.delete()
      } catch {
        /* ignore cache remove failure */
      }
    },
  })
}
