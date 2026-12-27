import type { Profile, ProfileChanges, ProfileLink } from '@/api/account'

export const linkLabels = {
  bandcamp: 'Bandcamp',
  substack: 'Substack',
  soundcloud: 'SoundCloud',
  instagram: 'Instagram',
  twitter: 'Twitter',
  tiktok: 'TikTok',
} as const satisfies Record<ProfileLink['platform'], string>

export type LinkPlatform = ProfileLink['platform']

export const linkPlatforms: ReadonlyArray<LinkPlatform> = [
  'bandcamp',
  'substack',
  'soundcloud',
  'instagram',
  'twitter',
  'tiktok',
]

export type LinkDraft = {
  readonly platform: LinkPlatform
  readonly url: string
}

export type ProfileDraft = {
  readonly username: string
  readonly bio: string
  readonly links: ReadonlyArray<LinkDraft>
}

export const profileDraft = (profile: Profile): ProfileDraft => ({
  username: profile.username ?? '',
  bio: profile.bio ?? '',
  links: profile.socialLinks.map(({ platform, url }) => ({ platform, url })),
})

export const linkUrl = (value: string): string | null => {
  const text = value.trim()
  const url = URL.parse(/^[a-z][a-z0-9+.-]*:/i.test(text) ? text : `https://${text}`)

  if (!url || !['http:', 'https:'].includes(url.protocol)) return null

  return !/\s/.test(text) && /[^.]\.[^.]+$/.test(url.hostname) ? url.href : null
}

export const invalidLink = (draft: ProfileDraft) =>
  draft.links.find(({ url }) => url.trim() !== '' && linkUrl(url) === null) ?? null

const cleanLinks = (links: ReadonlyArray<LinkDraft>): ReadonlyArray<ProfileLink> =>
  links
    .flatMap(({ platform, url }) => {
      const valid = linkUrl(url)

      return valid ? [{ platform, url: valid }] : []
    })
    .map((link, position) => ({ ...link, position }))

const sameLinks = (left: ReadonlyArray<ProfileLink>, right: ReadonlyArray<ProfileLink>) =>
  left.length === right.length &&
  left.every((link, index) => {
    const other = right[index]

    return link.platform === other?.platform && link.url === other.url
  })

export const profileChanges = (profile: Profile, draft: ProfileDraft): ProfileChanges => {
  const saved = profileDraft(profile)
  const links = cleanLinks(draft.links)
  const username = draft.username.trim().toLowerCase()

  return {
    ...(username === saved.username.toLowerCase() ? null : { username }),
    ...(draft.bio.trim() === saved.bio.trim() ? null : { bio: draft.bio.trim() }),
    ...(sameLinks(links, cleanLinks(saved.links)) ? null : { links }),
  }
}

export const profileDraftError = (profile: Profile, draft: ProfileDraft): string | null => {
  if (profile.username && !draft.username.trim()) return 'Your username cannot be empty.'
  const invalid = invalidLink(draft)

  return invalid ? `Check your ${linkLabels[invalid.platform]} link.` : null
}
