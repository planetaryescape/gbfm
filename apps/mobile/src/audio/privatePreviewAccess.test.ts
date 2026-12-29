import { Redacted } from 'effect'
import { expect, test } from 'vitest'

import {
  canStartPrivatePreview,
  privatePreviewOrigin,
  isCoordinatedPrivatePreviewNative,
  privatePreviewScopeChanged,
} from './privatePreviewAccess'

test('uses the deployed production origin only for the production API', () => {
  expect(privatePreviewOrigin('https://api.goosebumps.fm', undefined)).toBe('https://goosebumps.fm')
  expect(privatePreviewOrigin('https://staging.example.test', undefined)).toBeNull()
})

test('private playback requires native capability, an authenticated identity, and an origin', () => {
  expect(canStartPrivatePreview('owner', 'token', 'https://goosebumps.fm', true)).toBe(true)
  expect(canStartPrivatePreview('owner', 'token', 'https://goosebumps.fm', false)).toBe(false)
  expect(canStartPrivatePreview('anonymous', 'token', 'https://goosebumps.fm', true)).toBe(false)
  expect(canStartPrivatePreview('owner', null, 'https://goosebumps.fm', true)).toBe(false)
  expect(canStartPrivatePreview('owner', 'token', null, true)).toBe(false)
})

test('admits only the supported native coordination version with all required methods', () => {
  const native = {
    coordinatedSessionVersion: 1,
    addListener: () => {},
    begin: () => {},
    grant: () => {},
    install: () => {},
    prepare: () => {},
    play: () => {},
    pause: () => {},
    seek: () => {},
    volume: () => {},
    clear: () => {},
  }

  expect(isCoordinatedPrivatePreviewNative(native)).toBe(true)
  expect(isCoordinatedPrivatePreviewNative(null)).toBe(false)
  expect(isCoordinatedPrivatePreviewNative(undefined)).toBe(false)
  expect(
    isCoordinatedPrivatePreviewNative({ ...native, coordinatedSessionVersion: undefined }),
  ).toBe(false)
  expect(isCoordinatedPrivatePreviewNative({ ...native, coordinatedSessionVersion: 0 })).toBe(false)
  expect(isCoordinatedPrivatePreviewNative({ ...native, coordinatedSessionVersion: 2 })).toBe(false)
  expect(isCoordinatedPrivatePreviewNative({ ...native, coordinatedSessionVersion: '1' })).toBe(
    false,
  )

  for (const method of Object.keys(native).filter((key) => key !== 'coordinatedSessionVersion')) {
    expect(isCoordinatedPrivatePreviewNative({ ...native, [method]: undefined })).toBe(false)
  }
})

test('logout, account switching, or token changes invalidate the owning scope', () => {
  const owner = { identity: 'owner', token: Redacted.make('token') }

  expect(privatePreviewScopeChanged(owner, 'owner', 'token')).toBe(false)
  expect(privatePreviewScopeChanged(owner, null, null)).toBe(true)
  expect(privatePreviewScopeChanged(owner, 'other', 'token')).toBe(true)
  expect(privatePreviewScopeChanged(owner, 'owner', 'new-token')).toBe(true)
})

test('accepts only an explicitly configured exact HTTPS origin', () => {
  expect(privatePreviewOrigin('https://staging.example.test', 'https://gbfm.local.pxp.sh')).toBe(
    'https://gbfm.local.pxp.sh',
  )
  expect(privatePreviewOrigin('https://staging.example.test', 'http://localhost')).toBeNull()
  expect(
    privatePreviewOrigin('https://staging.example.test', 'https://example.test/path'),
  ).toBeNull()
})
