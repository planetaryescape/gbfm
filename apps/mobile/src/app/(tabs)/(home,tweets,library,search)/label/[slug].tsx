import { useLocalSearchParams } from 'expo-router'

import { LabelScreen } from '@/features/search/LabelScreen'

export default function LabelRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>()

  return <LabelScreen slug={slug} />
}
