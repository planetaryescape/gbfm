import { useRouter } from 'expo-router'

import { Chip, ChipGroup } from '@/components/Chip'
import { routes } from '@/navigation/routes'
import { tagLabel } from '@/tweets/tagText'

export function TagChips({ tags }: { readonly tags: ReadonlyArray<string> }) {
  const router = useRouter()

  return (
    <ChipGroup>
      {tags.map((tag) => (
        <Chip key={tag} label={tagLabel(tag)} onPress={() => router.push(routes.tag(tag))} />
      ))}
    </ChipGroup>
  )
}
