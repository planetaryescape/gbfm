import { useLocalSearchParams } from 'expo-router'

import { MixScreen } from '@/features/listening/MixScreen'

export default function MixRoute() {
  const { slug } = useLocalSearchParams<{ slug: string }>()

  return <MixScreen slug={slug} />
}
