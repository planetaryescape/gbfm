import { useLocalSearchParams } from 'expo-router'

import { ShowScreen } from '@/features/listening/ShowScreen'

export default function ShowRoute() {
  const { slug, title, draft } = useLocalSearchParams<{
    slug: string
    title?: string
    draft?: string
  }>()

  return <ShowScreen slug={slug} title={title} draft={draft} />
}
