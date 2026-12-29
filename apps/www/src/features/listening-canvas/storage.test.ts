import { describe, expect, it } from 'vitest'

import { type PlaylistTarget, playlistStorage, playlistTargetStorage } from './storage'

const makeStorage = () => {
  const values = new Map<string, string>()

  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
  }
}

const legacyKey = 'gbfm:canvas:boneless:playlist'

describe('canvas playlist storage', () => {
  it('keeps ordered selections separate per user and content', () => {
    const storage = makeStorage()
    const alice = playlistStorage('boneless', { identity: 'alice', contentId: 'post-1' })

    expect(alice.write(['03', '01', '06'], storage)).toBe(true)
    expect(alice.read(storage)).toEqual(['03', '01', '06'])
    expect(
      playlistStorage('boneless', { identity: 'bob', contentId: 'post-1' }).read(storage),
    ).toEqual([])
    expect(
      playlistStorage('boneless', { identity: 'alice', contentId: 'post-2' }).read(storage),
    ).toEqual([])
    expect(storage.getItem(legacyKey)).toBeNull()
  })

  it('preserves anonymous legacy picks and migrates them once to the first signed-in scope', () => {
    const storage = makeStorage()
    storage.setItem(legacyKey, JSON.stringify(['01', '03']))

    const anonymous = playlistStorage('boneless', { identity: 'anonymous', contentId: 'post-1' })

    expect(anonymous.read(storage)).toEqual(['01', '03'])
    expect(storage.getItem(legacyKey)).toBe(JSON.stringify(['01', '03']))

    anonymous.write(['03', '01'], storage)

    expect(storage.getItem(legacyKey)).toBe(JSON.stringify(['03', '01']))

    const alice = playlistStorage('boneless', { identity: 'alice', contentId: 'post-1' })

    expect(alice.read(storage)).toEqual(['03', '01'])
    expect(storage.getItem(legacyKey)).toBeNull()
    expect(
      playlistStorage('boneless', { identity: 'bob', contentId: 'post-1' }).read(storage),
    ).toEqual([])
  })

  it('ignores malformed playlist data instead of throwing', () => {
    const storage = makeStorage()
    const alice = playlistStorage('boneless', { identity: 'alice', contentId: 'post-1' })

    storage.setItem('gbfm:canvas:boneless:post-1:alice:playlist', '{not json')

    expect(alice.read(storage)).toEqual([])
  })

  it('stores an explicit target per scope and clears it on request', () => {
    const storage = makeStorage()
    const alice = playlistTargetStorage('boneless', { identity: 'alice', contentId: 'post-1' })

    const target: PlaylistTarget = {
      provider: 'spotify',
      playlistId: 'pl-1',
      name: 'Road playlist',
    }

    expect(alice.write(target, storage)).toBe(true)
    expect(alice.read(storage)).toEqual(target)
    expect(
      playlistTargetStorage('boneless', { identity: 'bob', contentId: 'post-1' }).read(storage),
    ).toBeNull()
    expect(
      playlistTargetStorage('boneless', { identity: 'alice', contentId: 'post-2' }).read(storage),
    ).toBeNull()

    expect(alice.write(null, storage)).toBe(true)
    expect(alice.read(storage)).toBeNull()
  })
})
