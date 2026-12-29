import { describe, expect, it } from 'vitest'

import {
  legacyCanvasPlaylistKey,
  type PlaylistTarget,
  playlistStorage,
  playlistTargetStorage,
} from './storage'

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

const legacyKey = legacyCanvasPlaylistKey('boneless')

describe('canvas playlist storage', () => {
  it('keeps ordered selections separate per user and content', () => {
    const storage = makeStorage()
    const alice = playlistStorage('boneless', { identity: 'alice', contentId: 'post-1' })

    expect(alice.write(['spotify:track:03', 'spotify:track:01'], storage)).toBe(true)
    expect(alice.read(storage)).toEqual(['spotify:track:03', 'spotify:track:01'])
    expect(
      playlistStorage('boneless', { identity: 'bob', contentId: 'post-1' }).read(storage),
    ).toEqual([])
    expect(
      playlistStorage('boneless', { identity: 'alice', contentId: 'post-2' }).read(storage),
    ).toEqual([])
    expect(storage.getItem(legacyKey)).toBeNull()
  })

  it('does not expose or migrate unowned legacy picks to anonymous or signed-in scopes', () => {
    const storage = makeStorage()
    const legacyRaw = JSON.stringify(['01', '03'])

    storage.setItem(legacyKey, legacyRaw)

    const anonymous = playlistStorage('boneless', { identity: 'anonymous', contentId: 'post-1' })
    const alice = playlistStorage('boneless', { identity: 'alice', contentId: 'post-1' })
    const bob = playlistStorage('boneless', { identity: 'bob', contentId: 'post-1' })

    expect(anonymous.read(storage)).toEqual([])
    expect(alice.read(storage)).toEqual([])
    expect(bob.read(storage)).toEqual([])
    expect(storage.getItem(legacyKey)).toBe(legacyRaw)

    anonymous.write(['spotify:track:01'], storage)
    alice.write(['spotify:track:03'], storage)

    expect(anonymous.read(storage)).toEqual(['spotify:track:01'])
    expect(alice.read(storage)).toEqual(['spotify:track:03'])
    expect(bob.read(storage)).toEqual([])
    expect(storage.getItem(legacyKey)).toBe(legacyRaw)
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
