import { expect, test } from 'vitest'

import { isPrivateAudio } from './privateAudio'

test('recognizes private asset paths without treating public or external audio as private', () => {
  expect(isPrivateAudio('https://cdn.example.test/user-content/private/owner/audio/file.mp3')).toBe(
    true,
  )
  expect(isPrivateAudio('https://cdn.example.test/mixes/private/owner/file.mp3')).toBe(true)
  expect(isPrivateAudio('/user-content/private/owner/file.mp3')).toBe(true)
  expect(isPrivateAudio('https://cdn.example.test/user-content/public/owner/file.mp3')).toBe(false)
  expect(isPrivateAudio('https://example.test/song.mp3')).toBe(false)
  expect(isPrivateAudio('not a URL')).toBe(false)
})
