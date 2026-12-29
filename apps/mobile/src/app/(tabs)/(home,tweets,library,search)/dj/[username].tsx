import { useLocalSearchParams } from 'expo-router'

import { DjScreen } from '@/features/search/DjScreen'

export default function DjRoute() {
  const { username } = useLocalSearchParams<{ username: string }>()

  return <DjScreen username={username} />
}
