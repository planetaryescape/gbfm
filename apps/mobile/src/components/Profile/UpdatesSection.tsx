import * as Updates from 'expo-updates'
import { Alert } from 'react-native'

import { SettingsRow, SettingsSection } from '@/components/SettingsGroup'
import { runningUpdateLabel, updateStatus } from '@/updates/updateStatus'

const checkForUpdate = async () => {
  try {
    const result = await Updates.checkForUpdateAsync()

    if (result.isAvailable || result.isRollBackToEmbedded) await Updates.fetchUpdateAsync()
  } catch {
    // useUpdates exposes check and download failures to the row.
  }
}

const restart = () => {
  void Updates.reloadAsync().catch(() =>
    Alert.alert('Could not restart', 'Close and reopen the app to update.'),
  )
}

export function UpdatesSection() {
  const updates = Updates.useUpdates()

  if (!Updates.isEnabled) return null

  const { action, title, detail } = updateStatus(updates)
  const onPress = action === 'restart' ? restart : () => void checkForUpdate()

  return (
    <SettingsSection title='Updates'>
      <SettingsRow title={title} detail={detail} {...(action ? { onPress } : {})} />
      <SettingsRow title='Running' value={runningUpdateLabel(updates.currentlyRunning)} />
    </SettingsSection>
  )
}
