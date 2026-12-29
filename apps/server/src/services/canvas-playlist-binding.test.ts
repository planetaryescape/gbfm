import { expect, test } from 'vitest'

import { parseCanvasPlaylistBinding } from './canvas-playlist-binding'

test('binding requires a matching post and a nonempty playlist id', () => {
  expect(
    parseCanvasPlaylistBinding(JSON.stringify({ postId: 'post', playlistId: 'list' }), 'post'),
  ).toBe('list')

  for (const value of [
    null,
    {},
    { postId: 'other', playlistId: 'list' },
    { postId: 'post', playlistId: ' ' },
    { postId: 'post', playlistId: 1 },
  ])
    expect(parseCanvasPlaylistBinding(JSON.stringify(value), 'post')).toBeUndefined()
})
