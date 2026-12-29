import { Stack } from 'expo-router'

import { useFloatingHeaderOptions, useStackScreenOptions } from '@/theme/navigation'

export const unstable_settings = {
  initialRouteName: 'index',
  library: { initialRouteName: 'library' },
  search: { initialRouteName: 'search' },
}

const roots = { home: 'index', library: 'library', search: 'search' } as const

type Segment = `(${keyof typeof roots})`

const rootOf = (segment: Segment) => {
  if (segment === '(library)') return roots.library

  return segment === '(search)' ? roots.search : roots.home
}

export default function SharedStackLayout({ segment }: { readonly segment: Segment }) {
  const screenOptions = useStackScreenOptions()
  const floatingHeader = useFloatingHeaderOptions()

  return (
    <Stack screenOptions={{ ...screenOptions, ...floatingHeader }}>
      <Stack.Screen name={rootOf(segment)} options={{ headerShown: false }} />
    </Stack>
  )
}
