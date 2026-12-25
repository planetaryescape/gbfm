import { dark, light } from '@gbfm/theme'
import { Option, Schema } from 'effect'

export const Theme = Schema.Literals(['light', 'dark', 'system'])

export type Theme = typeof Theme.Type

export type ResolvedTheme = 'light' | 'dark'

const THEME_COOKIE = 'gbfm-theme'

export const readThemeCookie = (cookieHeader: string | null): ResolvedTheme | undefined => {
  if (!cookieHeader) return undefined

  for (const part of cookieHeader.split(';')) {
    const [rawName, ...rest] = part.split('=')

    if (rawName?.trim() !== THEME_COOKIE) continue
    const value = rest.join('=').trim()

    if (value === 'light' || value === 'dark') return value

    return undefined
  }

  return undefined
}

const syncThemeCookie = (theme: Theme) => {
  try {
    const secure = location.protocol === 'https:' ? '; Secure' : ''
    document.cookie = `${THEME_COOKIE}=${theme}; Path=/; SameSite=Lax; Max-Age=31536000${secure}`
  } catch {
    // Cookie writes can be blocked in restricted contexts; localStorage/system still work.
  }
}

export const readTheme = (): Theme => {
  try {
    return Option.getOrElse(
      Schema.decodeUnknownOption(Theme)(localStorage.getItem('vite-ui-theme')),
      () => 'system',
    )
  } catch {
    // Storage can be unavailable in private contexts; system remains usable.
    return 'system'
  }
}

const applyTheme = (theme: Theme) => {
  const resolved =
    theme === 'system'
      ? matchMedia('(prefers-color-scheme: dark)').matches
        ? 'dark'
        : 'light'
      : theme

  document.documentElement.classList.remove('light', 'dark')
  document.documentElement.classList.add(resolved)
  document.documentElement.dataset.theme = resolved
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', resolved === 'dark' ? dark.backgroundHex : light.backgroundHex)
  syncThemeCookie(theme)
}

export const saveTheme = (theme: Theme) => {
  try {
    localStorage.setItem('vite-ui-theme', theme)
  } catch {
    // Apply the preference for this page even when persistence is unavailable.
  }

  applyTheme(theme)
}

export const startTheme = () => {
  const media = matchMedia('(prefers-color-scheme: dark)')
  const refresh = () => applyTheme(readTheme())
  refresh()
  media.addEventListener('change', refresh)
  window.addEventListener('storage', refresh)

  return () => {
    media.removeEventListener('change', refresh)
    window.removeEventListener('storage', refresh)
  }
}
