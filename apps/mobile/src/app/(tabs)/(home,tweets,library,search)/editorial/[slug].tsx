import { useLocalSearchParams } from 'expo-router'

import { EditorialScreen } from '@/features/posts/EditorialScreen'

export default function EditorialRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>()

  return <EditorialScreen slug={slug} />
}
