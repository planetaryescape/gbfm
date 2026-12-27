import { expect, it } from 'vitest'

import { incomingShare } from './incomingShare'

it('splits a share into its link, title and service', () => {
  expect(
    incomingShare('Fixture Mix by Someone\n\nhttps://on.soundcloud.com/abc?si=1'),
  ).toMatchObject({
    url: 'https://on.soundcloud.com/abc?si=1',
    title: 'Fixture Mix by Someone',
    source: 'SoundCloud',
  })
})

it('keeps the title when the link sits in the same line', () => {
  expect(incomingShare('Listen to Fixture https://open.spotify.com/track/1 now').title).toBe(
    'Listen to Fixture now',
  )
})

it('does not mistake a lookalike domain for a known service', () => {
  expect(incomingShare('https://www.notspotify.com/track/1').source).toBe('notspotify.com')
})

it('has no title for a bare link and no link for plain text', () => {
  expect(incomingShare('https://youtu.be/abc')).toMatchObject({ title: null, source: 'YouTube' })
  expect(incomingShare('Just a thought')).toMatchObject({ url: null, source: null })
})
