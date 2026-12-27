import { MenuView } from '@expo/ui/community/menu'
import { Match } from 'effect'
import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { GlassRound, GlassRoundButton } from '@/components/GlassButton'
import { routes } from '@/navigation/routes'

import type { LibraryTab } from './libraryTab'

const addMix = 'Add a mix to hear'

const addReminder = 'Add a reminder'

function AddMenu() {
  const router = useRouter()

  return (
    <MenuView
      actions={[
        { id: addMix, title: addMix },
        { id: addReminder, title: addReminder },
      ]}
      onPressAction={({ nativeEvent }) =>
        router.push(nativeEvent.event === addMix ? routes.newPileEntry : routes.newReminder)
      }>
      <View accessible accessibilityRole='button' accessibilityLabel='Add to your library'>
        <GlassRound symbol='add' />
      </View>
    </MenuView>
  )
}

export function AddButton({ tab }: { readonly tab: LibraryTab }) {
  const router = useRouter()

  return Match.value(tab).pipe(
    Match.when('saved', () => <AddMenu />),
    Match.when('to-hear', () => (
      <GlassRoundButton
        symbol='add'
        label={addMix}
        onPress={() => router.push(routes.newPileEntry)}
      />
    )),
    Match.when('reminders', () => (
      <GlassRoundButton
        symbol='add'
        label={addReminder}
        onPress={() => router.push(routes.newReminder)}
      />
    )),
    Match.exhaustive,
  )
}
