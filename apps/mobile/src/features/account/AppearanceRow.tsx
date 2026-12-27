import { MenuView } from '@expo/ui/community/menu'
import { Effect } from 'effect'
import { Alert, View } from 'react-native'

import { SettingsRow } from '@/components/SettingsGroup'
import {
  type ColorSchemePreference,
  useColorSchemePreference,
  useSetColorSchemePreference,
} from '@/store/preferences'

const choices: ReadonlyArray<{
  readonly value: ColorSchemePreference
  readonly label: string
}> = [
  { value: 'system', label: 'Automatic' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
]

export function AppearanceRow() {
  const preference = useColorSchemePreference()
  const setPreference = useSetColorSchemePreference()
  const label = choices.find(({ value }) => value === preference)?.label ?? 'Automatic'

  const choose = (id: string) => {
    const choice = choices.find(({ value }) => value === id)

    if (!choice) return
    Effect.runSync(
      setPreference(choice.value).pipe(
        Effect.catch(() =>
          Effect.sync(() => Alert.alert('Could not save your choice', 'Please try again.')),
        ),
      ),
    )
  }

  return (
    <MenuView
      style={{ alignSelf: 'stretch' }}
      actions={choices.map((choice) => ({
        id: choice.value,
        title: choice.label,
        state: choice.value === preference ? 'on' : 'off',
      }))}
      onPressAction={({ nativeEvent }) => choose(nativeEvent.event)}>
      <View
        accessible
        accessibilityRole='button'
        accessibilityLabel='Appearance'
        accessibilityValue={{ text: label }}
        style={{ alignSelf: 'stretch' }}>
        <SettingsRow title='Appearance' value={label} />
      </View>
    </MenuView>
  )
}
