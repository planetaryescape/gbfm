import { Stack } from 'expo-router'
import { Platform } from 'react-native'

import { useThemeColors } from '@/theme/colors'

export function HeaderBack({ onPress }: { readonly onPress: () => void }) {
  if (Platform.OS !== 'ios') return null

  return (
    <>
      <Stack.Screen options={{ headerBackVisible: false }} />
      <Stack.Toolbar placement='left'>
        <Stack.Toolbar.Button icon='chevron.left' accessibilityLabel='Back' onPress={onPress} />
      </Stack.Toolbar>
    </>
  )
}

export function HeaderCancel({
  onPress,
  disabled = false,
}: {
  readonly onPress: () => void
  readonly disabled?: boolean
}) {
  return (
    <>
      <Stack.Screen options={{ headerBackVisible: false }} />
      <Stack.Toolbar placement='left'>
        <Stack.Toolbar.Button disabled={disabled} onPress={onPress}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    </>
  )
}

export function HeaderSave({
  onPress,
  busy,
  disabled,
}: {
  readonly onPress: () => void
  readonly busy: boolean
  readonly disabled: boolean
}) {
  const colors = useThemeColors()

  return (
    <Stack.Toolbar placement='right'>
      <Stack.Toolbar.Button tintColor={colors.tint} disabled={busy || disabled} onPress={onPress}>
        {busy ? 'Saving' : 'Save'}
      </Stack.Toolbar.Button>
    </Stack.Toolbar>
  )
}
