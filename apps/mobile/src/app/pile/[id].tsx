import { useLocalSearchParams } from 'expo-router'

import { PileEntryScreen } from '@/features/library/PileEntryScreen'

export default function PileEntryRoute() {
  const { id } = useLocalSearchParams<{ id: string }>()

  return <PileEntryScreen id={id} />
}
