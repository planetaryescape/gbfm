import { Stack } from 'expo-router'
import { Text, View } from 'react-native'

import { Button } from '@/components/Button'
import { openSettingsLink } from '@/components/Profile/openSettingsLink'
import { SettingsScreen } from '@/components/Profile/SettingsScreen'
import { useThemeColors } from '@/theme/colors'

export function WebRemindersScreen() {
  const colors = useThemeColors()

  return (
    <>
      <Stack.Screen options={{ title: 'Music reminders' }} />
      <SettingsScreen>
        <View style={{ gap: 12 }}>
          <Text
            accessibilityRole='header'
            style={{ color: colors.strong, fontWeight: '600', fontSize: 20 }}>
            Your music reminders
          </Text>
          <Text style={{ color: colors.text, fontSize: 14, lineHeight: 22 }}>
            View and manage your reminders on the website. Sign in with your Goosebumps FM account.
          </Text>
          <Button
            label='Open reminders on web'
            role='link'
            onPress={() => openSettingsLink('https://goosebumps.fm/reminders')}
          />
        </View>
      </SettingsScreen>
    </>
  )
}
