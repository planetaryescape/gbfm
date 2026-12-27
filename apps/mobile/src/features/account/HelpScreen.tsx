import Constants from 'expo-constants'
import * as Updates from 'expo-updates'
import { useState } from 'react'
import { Alert } from 'react-native'

import { AppText } from '@/components/AppText'
import { BottomSheet } from '@/components/BottomSheet'
import { openSettingsLink } from '@/components/Profile/openSettingsLink'
import { SettingsRow, SettingsSection } from '@/components/SettingsGroup'
import { runningUpdateLabel, updateStatus } from '@/updates/updateStatus'

import { FormScreen } from './FormScreen'
import { HeaderBack } from './HeaderAction'
import { useClose } from './useClose'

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

function UpdateRow({ updates }: { readonly updates: ReturnType<typeof Updates.useUpdates> }) {
  const { action, title, detail } = updateStatus(updates)
  const onPress = action === 'restart' ? restart : () => void checkForUpdate()

  return <SettingsRow title={title} detail={detail} {...(action ? { onPress } : null)} />
}

export function HelpScreen() {
  const [sharingHelp, setSharingHelp] = useState(false)
  const updates = Updates.useUpdates()
  const close = useClose()

  return (
    <FormScreen>
      <HeaderBack onPress={close} />
      <SettingsSection>
        <SettingsRow title='How sharing to the app works' onPress={() => setSharingHelp(true)} />
        <SettingsRow
          title='Visit goosebumps.fm'
          onPress={() => openSettingsLink('https://goosebumps.fm')}
        />
      </SettingsSection>
      <SettingsSection>
        <SettingsRow
          title='Privacy policy'
          onPress={() => openSettingsLink('https://goosebumps.fm/privacy')}
        />
        <SettingsRow
          title='Terms of use'
          onPress={() => openSettingsLink('https://goosebumps.fm/terms')}
        />
      </SettingsSection>
      <SettingsSection>
        <SettingsRow
          title='Version'
          detail={`Build ${Constants.nativeBuildVersion ?? 'development'}, update ${runningUpdateLabel(updates.currentlyRunning).toLowerCase()}`}
          value={Constants.expoConfig?.version ?? 'Unknown'}
        />
        {Updates.isEnabled ? <UpdateRow updates={updates} /> : null}
      </SettingsSection>
      <BottomSheet
        visible={sharingHelp}
        title='Sharing to the app'
        onClose={() => setSharingHelp(false)}>
        <AppText>
          In another app, tap Share, then choose gbfm. If you do not see it, tap More and add it to
          your favourites.
        </AppText>
        <AppText style={{ paddingTop: 12 }}>
          You can set a reminder for a link, add it to To hear, or write a tweet about it. Nothing
          is published until you post it.
        </AppText>
      </BottomSheet>
    </FormScreen>
  )
}
