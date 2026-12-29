import { Effect } from 'effect'
import { Stack, useLocalSearchParams, useRootNavigationState, useRouter } from 'expo-router'
import { type ComponentRef, useRef, useState } from 'react'
import { Alert, type TextInput, View } from 'react-native'

import { normalizeEmail } from '@/api/account'
import { login } from '@/api/auth'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { loginContinuation, loginDestination, loginReturnsToCaller } from '@/navigation/loginIntent'
import { routes } from '@/navigation/routes'
import { useSetAuth } from '@/store/auth'
import { useLoginSubmission } from '@/store/useLoginSubmission'

import { EmailField } from './EmailField'
import { FormError } from './FormMessage'
import { FormScreen } from './FormScreen'
import { HeaderCancel } from './HeaderAction'
import { PasswordField } from './PasswordField'
import { TextLink } from './TextLink'
import { useClose } from './useClose'

export function SignInScreen() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const passwordInput = useRef<ComponentRef<typeof TextInput>>(null)
  const { busy, error, submit } = useLoginSubmission()
  const setAuth = useSetAuth()
  const router = useRouter()
  const rootNavigationState = useRootNavigationState()
  const params = useLocalSearchParams<{ reply?: string; intent?: string; slug?: string }>()
  const close = useClose()
  const ready = email.trim().length > 0 && password.length > 0 && !busy

  const signIn = () => {
    if (!ready) return
    void submit(login({ email: normalizeEmail(email), password }).pipe(Effect.tap(setAuth)), () => {
      const destination = loginDestination(params)

      if (!destination) return close()

      if (loginReturnsToCaller(params, rootNavigationState)) router.back()
      else router.dismissTo(destination.href)

      if (destination.notice) Alert.alert('Signed in', destination.notice)
    })
  }

  return (
    <FormScreen>
      <Stack.Screen options={{ title: '' }} />
      <HeaderCancel onPress={close} />
      <AppText variant='title'>Sign in</AppText>
      <EmailField
        value={email}
        onChangeText={setEmail}
        returnKeyType='next'
        submitBehavior='submit'
        onSubmitEditing={() => passwordInput.current?.focus()}
      />
      <PasswordField
        ref={passwordInput}
        label='Password'
        autoComplete='current-password'
        textContentType='password'
        value={password}
        onChangeText={setPassword}
        returnKeyType='go'
        onSubmitEditing={signIn}
      />
      <FormError message={error} />
      <Button label='Sign in' variant='primary' busy={busy} disabled={!ready} onPress={signIn} />
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          justifyContent: 'space-between',
          columnGap: 16,
        }}>
        <TextLink
          label='Forgot password?'
          onPress={() =>
            router.push({ pathname: routes.resetPassword, params: { email: email.trim() } })
          }
        />
        <TextLink
          label='Create an account'
          onPress={() => {
            const continuation = loginContinuation(params)
            router.push(
              continuation
                ? { pathname: routes.createAccount, params: continuation }
                : routes.createAccount,
            )
          }}
        />
      </View>
    </FormScreen>
  )
}
