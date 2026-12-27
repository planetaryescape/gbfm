import { Predicate, Redacted } from 'effect'

import type { PrivatePreviewNative } from './privatePreviewNative'

export const privatePreviewOrigin = (apiUrl: string, configuredOrigin: string | undefined) => {
  let candidate = configuredOrigin

  if (!candidate && apiUrl === 'https://api.goosebumps.fm') candidate = 'https://goosebumps.fm'

  if (!candidate) return null

  try {
    const url = new URL(candidate)

    return url.protocol === 'https:' && url.origin === candidate ? candidate : null
  } catch {
    return null
  }
}

export const canStartPrivatePreview = (
  identity: string | null,
  token: string | null,
  origin: string | null,
  nativeReady: boolean,
) => Boolean(nativeReady && identity && identity !== 'anonymous' && token && origin)

export const privatePreviewScopeChanged = (
  owner: PrivatePreviewOwner,
  identity: string | null,
  token: string | null,
) =>
  owner.identity !== identity ||
  (owner.token === null ? token !== null : Redacted.value(owner.token) !== token)

export type PrivatePreviewOwner = {
  readonly identity: string | null
  readonly token: Redacted.Redacted | null
}

export const isCoordinatedPrivatePreviewNative = (
  native: unknown,
): native is PrivatePreviewNative =>
  Predicate.isObject(native) &&
  native.coordinatedSessionVersion === 1 &&
  Predicate.isFunction(native.addListener) &&
  Predicate.isFunction(native.begin) &&
  Predicate.isFunction(native.grant) &&
  Predicate.isFunction(native.install) &&
  Predicate.isFunction(native.prepare) &&
  Predicate.isFunction(native.play) &&
  Predicate.isFunction(native.pause) &&
  Predicate.isFunction(native.seek) &&
  Predicate.isFunction(native.volume) &&
  Predicate.isFunction(native.clear)
