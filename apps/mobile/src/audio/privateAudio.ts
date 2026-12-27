import { isPrivateMediaPath } from '@gbfm/core/media-preview'

export const isPrivateAudio = (value: string): boolean => {
  try {
    const url = new URL(value, 'https://local.invalid')

    return isPrivateMediaPath(url.pathname)
  } catch {
    return false
  }
}
