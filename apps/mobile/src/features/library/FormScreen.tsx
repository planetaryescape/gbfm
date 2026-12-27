import { Stack } from 'expo-router'
import type { ReactNode } from 'react'
import { Platform, ScrollView } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { useIsOffline } from '@/store/useIsOffline'
import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

export function FormScreen({ children }: { readonly children: ReactNode }) {
  const colors = useThemeColors()
  const offline = useIsOffline()

  return (
    <ScrollView
      style={{ flex: 1, backgroundColor: colors.background }}
      contentInsetAdjustmentBehavior='automatic'
      automaticallyAdjustKeyboardInsets
      keyboardDismissMode='interactive'
      keyboardShouldPersistTaps='handled'
      contentContainerStyle={{ gap: 12, padding: spacing.page, paddingBottom: spacing.section }}>
      {offline ? (
        <AppText tone='dim' accessibilityRole='alert'>
          You are offline. Reconnect before saving changes.
        </AppText>
      ) : null}
      {children}
    </ScrollView>
  )
}

export function FormActions({
  canSave,
  busy,
  onCancel,
  onSave,
}: {
  readonly canSave: boolean
  readonly busy: boolean
  readonly onCancel: () => void
  readonly onSave: () => void
}) {
  const colors = useThemeColors()
  const blocked = busy || !canSave
  const saveLabel = busy ? 'Saving' : 'Save'

  if (Platform.OS !== 'ios')
    return (
      <Stack.Screen
        options={{
          headerLeft: () => <Button label='Cancel' variant='quiet' onPress={onCancel} />,
          headerRight: () => (
            <Button label={saveLabel} variant='quiet' disabled={blocked} onPress={onSave} />
          ),
        }}
      />
    )

  return (
    <>
      <Stack.Toolbar placement='left'>
        <Stack.Toolbar.Button onPress={onCancel}>Cancel</Stack.Toolbar.Button>
      </Stack.Toolbar>
      <Stack.Toolbar placement='right'>
        <Stack.Toolbar.Button onPress={onSave} disabled={blocked} tintColor={colors.tint}>
          {saveLabel}
        </Stack.Toolbar.Button>
      </Stack.Toolbar>
    </>
  )
}
