import { Stack } from 'expo-router'

import { useThemeColors } from '@/theme/colors'

export function ComposerHeader({
  signedIn,
  busy,
  label,
  busyLabel = 'Saving',
  disabled,
  onCancel,
  onSubmit,
  onSignIn,
}: {
  readonly signedIn: boolean
  readonly busy: boolean
  readonly label: string
  readonly busyLabel?: string
  readonly disabled: boolean
  readonly onCancel: () => void
  readonly onSubmit: () => void
  readonly onSignIn: () => void
}) {
  const colors = useThemeColors()

  return (
    <>
      <Stack.Screen options={{ title: '', headerBackVisible: false }} />
      <Stack.Toolbar placement='left'>
        <Stack.Toolbar.Button accessibilityLabel='Cancel' disabled={busy} onPress={onCancel}>
          Cancel
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement='right'>
        {signedIn ? (
          <Stack.Toolbar.Button
            variant='plain'
            tintColor={colors.tint}
            disabled={busy || disabled}
            onPress={onSubmit}>
            {busy ? busyLabel : label}
          </Stack.Toolbar.Button>
        ) : (
          <Stack.Toolbar.Button variant='plain' tintColor={colors.tint} onPress={onSignIn}>
            Sign in
          </Stack.Toolbar.Button>
        )}
      </Stack.Toolbar>
    </>
  )
}
