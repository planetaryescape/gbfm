import { describe, expect, it } from 'vitest'

import { appleMusicEntityFromUrl } from './entity'

describe('Apple playback links', () => {
  it('uses the song selection rather than the album ID', () => {
    expect(appleMusicEntityFromUrl('https://music.apple.com/za/album/mount/123?i=456')).toEqual({
      kind: 'song',
      id: '456',
    })
    expect(appleMusicEntityFromUrl('https://music.apple.com/us/song/example/456')).toEqual({
      kind: 'song',
      id: '456',
    })
    expect(appleMusicEntityFromUrl('https://music.apple.com/za/album/example/123')).toEqual({
      kind: 'album',
      id: '123',
    })
    expect(appleMusicEntityFromUrl('https://music.apple.com/za/playlist/example/pl.abcd')).toEqual({
      kind: 'playlist',
      id: 'pl.abcd',
    })
  })

  it('rejects ambiguous selections and unsafe or unsupported links', () => {
    for (const url of [
      'https://music.apple.com/za/album/x/123?i=456&i=789',
      'https://music.apple.com.evil.test/za/song/x/123',
      'http://music.apple.com/za/song/x/123',
      'https://user@music.apple.com/za/song/x/123',
      'https://music.apple.com:8443/za/song/x/123',
      'https://music.apple.com/za/artist/x/123',
      'https://music.apple.com/za/album/x/123?i=oops',
      'https://music.apple.com/za/song/x/123?i=456',
      'https://music.apple.com/za/song/x/0',
      'https://music.apple.com/za/song/x/123#fragment',
    ])
      expect(appleMusicEntityFromUrl(url)).toBeNull()
  })
})
