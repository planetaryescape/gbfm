import { useRouter } from 'expo-router'
import { View } from 'react-native'

import type { Show } from '@/api/shows'
import { DraftLabel } from '@/components/DraftLabel'
import { ShowCard } from '@/components/ShowCard'
import { routes } from '@/navigation/routes'

export function ShowLink({ show }: { readonly show: Show }) {
  const router = useRouter()

  return (
    <View style={{ gap: 4 }}>
      <ShowCard show={show} onPress={() => router.push(routes.show(show))} />
      {show.draft ? <DraftLabel /> : null}
    </View>
  )
}
