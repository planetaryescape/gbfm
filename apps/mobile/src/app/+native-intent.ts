import type { NativeIntent } from 'expo-router'

const contentRoutes: Readonly<Record<string, string>> = {
  mixes: 'mix',
  shows: 'show',
  tweets: 'tweet',
  editorial: 'editorial',
  labels: 'label',
  tags: 'tag',
  djs: 'dj',
}

export const redirectSystemPath: NativeIntent['redirectSystemPath'] = ({ path }) => {
  try {
    const url = new URL(path, 'https://goosebumps.fm')
    if (
      url.protocol !== 'https:' ||
      !['goosebumps.fm', 'www.goosebumps.fm'].includes(url.host) ||
      url.username ||
      url.password
    )
      return path
    const parts = url.pathname.split('/').filter(Boolean)
    const route =
      parts.length === 2 && parts[0] && Object.hasOwn(contentRoutes, parts[0])
        ? contentRoutes[parts[0]]
        : undefined
    const slug = parts[1] ? decodeURIComponent(parts[1]) : null
    if (!route || !slug || /[\s/\\?#]/.test(slug)) return path

    return `/${route}/${encodeURIComponent(slug)}`
  } catch {
    return path
  }
}
