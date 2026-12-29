import { Effect } from 'effect'
import { Stack, useLocalSearchParams } from 'expo-router'
import { useState } from 'react'
import { Alert, Linking, Platform } from 'react-native'

import { publicConnection, requestPasswordReset } from '@/api/account'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { useLoginSubmission } from '@/store/useLoginSubmission'

import { EmailField } from './EmailField'
import { FormError, FormNotice } from './FormMessage'
import { FormScreen } from './FormScreen'
import { HeaderCancel } from './HeaderAction'
import { useClose } from './useClose'

const openMail = () => {
  void Linking.openURL('message://').catch(() =>
    Alert.alert('Could not open Mail', 'Open your email app to find the link.'),
  )
}

export function ResetPasswordScreen() {
  const params = useLocalSearchParams<{ email?: string }>()
  const [email, setEmail] = useState(params.email ?? '')
  const [sent, setSent] = useState(0)
  const { busy, error, submit } = useLoginSubmission()
  const close = useClose()
  const address = email.trim()
  const ready = address.length > 0 && !busy

  const send = () => {
    if (!ready) return
    void submit(
      publicConnection.pipe(
        Effect.flatMap((connection) => requestPasswordReset(connection, address)),
      ),
      () => setSent((count) => count + 1),
    )
  }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: '' }} />
      <HeaderCancel onPress={close} />
      {sent > 0 ? (
        <>
          <AppText variant='title'>Check your email</AppText>
          <AppText tone='dim'>
            {`If ${address} has an account, a link to choose a new password is on its way.`}
          </AppText>
          <FormNotice message={sent > 1 ? 'Sent again.' : null} />
          <FormError message={error} />
          {Platform.OS === 'ios' ? (
            <Button label='Open Mail' variant='primary' onPress={openMail} />
          ) : null}
          <Button label='Send it again' busy={busy} onPress={send} />
        </>
      ) : (
        <>
          <AppText variant='title'>Reset your password</AppText>
          <AppText tone='dim'>We will email you a link to choose a new one.</AppText>
          <EmailField
            value={email}
            onChangeText={setEmail}
            returnKeyType='send'
            onSubmitEditing={send}
          />
          <FormError message={error} />
          <Button
            label='Send the link'
            variant='primary'
            busy={busy}
            disabled={!ready}
            onPress={send}
          />
        </>
      )}
    </FormScreen>
  )
}
