import type { PileEntry } from '@/api/pile'

const names: Readonly<Record<PileEntry['platform'], string>> = {
  youtube: 'YouTube',
  spotify: 'Spotify',
  soundcloud: 'SoundCloud',
  mixcloud: 'Mixcloud',
}

export const platformName = (platform: PileEntry['platform']) => names[platform]
