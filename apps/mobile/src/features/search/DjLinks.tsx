import type { Dj } from '@/api/djs'
import { Button } from '@/components/Button'
import { ChipGroup } from '@/components/Chip'
import { openSettingsLink } from '@/components/Profile/openSettingsLink'

type SocialLink = Dj['socialLinks'][number]

const platformNames: Record<SocialLink['platform'], string> = {
  bandcamp: 'Bandcamp',
  substack: 'Substack',
  soundcloud: 'SoundCloud',
  instagram: 'Instagram',
  twitter: 'Twitter',
  tiktok: 'TikTok',
}

export function DjLinks({ links }: { readonly links: ReadonlyArray<SocialLink> }) {
  return (
    <ChipGroup>
      {links.map(({ platform, url }) => (
        <Button
          key={url}
          role='link'
          label={platformNames[platform]}
          onPress={() => openSettingsLink(url)}
        />
      ))}
    </ChipGroup>
  )
}
