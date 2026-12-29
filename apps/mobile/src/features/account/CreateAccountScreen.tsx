import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import * as WebBrowser from 'expo-web-browser'
import { useState } from 'react'
import { Alert } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { loginContinuation } from '@/navigation/loginIntent'
import { routes } from '@/navigation/routes'

import { FormScreen } from './FormScreen'
import { HeaderCancel } from './HeaderAction'
import { useClose } from './useClose'

const SIGN_UP_PAGE = 'https://goosebumps.fm/auth/sign-up'

export function CreateAccountScreen() {
  const [returned, setReturned] = useState(false)
  const router = useRouter()
  const params = useLocalSearchParams<{ reply?: string; intent?: string; slug?: string }>()
  const close = useClose()

  const openSignUp = () => {
    void WebBrowser.openBrowserAsync(SIGN_UP_PAGE).then(
      () => setReturned(true),
      () => Alert.alert('Could not open goosebumps.fm', 'Please try again.'),
    )
  }

  const signIn = () => {
    const continuation = loginContinuation(params)
    router.dismissTo(
      continuation ? { pathname: routes.signIn, params: continuation } : routes.signIn,
    )
  }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: '' }} />
      <HeaderCancel onPress={close} />
      <AppText variant='title'>{returned ? 'Account ready?' : 'Create an account'}</AppText>
      <AppText tone='dim'>
        {returned
          ? 'Sign in here with the email and password you chose. We also emailed you a link to confirm your address.'
          : 'Choose your name, email and password on goosebumps.fm, then come back here to sign in.'}
      </AppText>
      <Button
        label={returned ? 'Sign in' : 'Continue on goosebumps.fm'}
        variant='primary'
        onPress={returned ? signIn : openSignUp}
      />
      <Button
        label={returned ? 'Open goosebumps.fm again' : 'I already have an account'}
        onPress={returned ? openSignUp : signIn}
      />
    </FormScreen>
  )
}
