import { describe, expect, it } from 'vitest'

import type { Profile } from '@/api/account'

import { linkUrl, profileChanges, profileDraft, profileDraftError } from './profileDraft'

const profile: Profile = {
  id: 'fixture-user',
  name: 'Fixture Listener',
  email: 'fixture@example.test',
  emailVerified: true,
  image: null,
  username: 'fixture',
  bio: 'Listener',
  avatarUrl: null,
  verified: true,
  socialLinks: [
    { platform: 'bandcamp', url: 'https://fixture.bandcamp.com', position: 0 },
    { platform: 'instagram', url: 'https://instagram.com/fixture', position: 1 },
  ],
}

const draft = profileDraft(profile)

describe('profileChanges', () => {
  it('finds nothing to save in an untouched or re-cased profile', () => {
    expect(profileChanges(profile, draft)).toEqual({})
    expect(profileChanges(profile, { ...draft, username: ' Fixture ' })).toEqual({})
  })

  it('sends an empty bio so it can be cleared', () => {
    expect(profileChanges(profile, { ...draft, bio: '  ' })).toEqual({ bio: '' })
  })

  it('drops an emptied link and closes the gap in positions', () => {
    const links = draft.links.map((link) =>
      link.platform === 'bandcamp' ? { ...link, url: '' } : link,
    )

    expect(profileChanges(profile, { ...draft, links })).toEqual({
      links: [{ platform: 'instagram', url: 'https://instagram.com/fixture', position: 0 }],
    })
  })
})

describe('profile links', () => {
  it('accepts an address typed without a scheme', () => {
    expect(linkUrl(' soundcloud.com/fixture ')).toBe('https://soundcloud.com/fixture')
  })

  it.each(['fixture', 'javascript:alert(1)', 'two words.com', '@fixture'])(
    'rejects %s',
    (value) => {
      expect(linkUrl(value)).toBeNull()
    },
  )

  it('names the link that needs fixing', () => {
    const links = [{ platform: 'soundcloud' as const, url: 'fixture' }]
    expect(profileDraftError(profile, { ...draft, links })).toBe('Check your SoundCloud link.')
  })
})
