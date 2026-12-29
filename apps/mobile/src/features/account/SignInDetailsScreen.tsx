import { Effect } from 'effect'
import { useState } from 'react'
import { Alert } from 'react-native'

import {
  normalizeEmail,
  saveSignInDetails,
  type SignInChanges,
  signedInConnection,
} from '@/api/account'
import { AppText } from '@/components/AppText'
import { useAuthStore } from '@/store/auth'
import { useLoginSubmission } from '@/store/useLoginSubmission'
import type { Session } from '@/store/useSession'

import { EmailField } from './EmailField'
import { FormError } from './FormMessage'
import { FormScreen } from './FormScreen'
import { HeaderCancel, HeaderSave } from './HeaderAction'
import { PasswordField } from './PasswordField'
import { SignedInOnly } from './SignedInOnly'
import { useClose } from './useClose'
import { useUpdateSessionUser } from './useUpdateSessionUser'

function SignInDetails({
  session,
  savedEmail,
  onDone,
}: {
  readonly session: Session
  readonly savedEmail: string
  readonly onDone: () => void
}) {
  const [email, setEmail] = useState(savedEmail)
  const [next, setNext] = useState('')
  const [current, setCurrent] = useState('')
  const { busy, error, submit } = useLoginSubmission()
  const updateSessionUser = useUpdateSessionUser()
  const address = normalizeEmail(email)
  const emailChanged = address !== normalizeEmail(savedEmail)
  const passwordReady = next.length === 0 || current.length > 0
  const canSave = address.length > 0 && passwordReady && (emailChanged || next.length > 0)

  const save = () => {
    const changes: SignInChanges = {
      ...(emailChanged ? { email: address } : null),
      ...(next ? { password: { current, next } } : null),
    }

    const passwordSaved = () => {
      setNext('')
      setCurrent('')
    }

    void submit(
      signedInConnection(session.token).pipe(
        Effect.flatMap((connection) => saveSignInDetails(connection, changes, passwordSaved)),
        Effect.tap(updateSessionUser),
      ),
      onDone,
    )
  }

  const confirm = () =>
    emailChanged
      ? Alert.alert(
          'Change your email?',
          `You will sign in with ${address}. Make sure it is spelled correctly.`,
          [
            { text: 'Cancel', style: 'cancel' },
            { text: 'Change email', onPress: save },
          ],
        )
      : save()

  return (
    <>
      <HeaderSave busy={busy} disabled={!canSave} onPress={confirm} />
      <EmailField value={email} onChangeText={setEmail} editable={!busy} />
      <PasswordField
        label='New password'
        placeholder='Leave empty to keep it'
        autoComplete='new-password'
        textContentType='newPassword'
        maxLength={128}
        editable={!busy}
        value={next}
        onChangeText={setNext}
      />
      {next ? (
        <>
          <PasswordField
            label='Current password'
            autoComplete='current-password'
            textContentType='password'
            editable={!busy}
            value={current}
            onChangeText={setCurrent}
          />
          <AppText variant='supporting' tone='dim'>
            Use at least 8 characters. Your current password confirms it is you.
          </AppText>
        </>
      ) : null}
      <FormError message={error} />
    </>
  )
}

export function SignInDetailsScreen() {
  const savedEmail = useAuthStore((state) => state.user?.email ?? '')
  const close = useClose()

  return (
    <FormScreen>
      <HeaderCancel onPress={close} />
      <SignedInOnly detail='You can change your email and password once you are signed in.'>
        {(session) => <SignInDetails session={session} savedEmail={savedEmail} onDone={close} />}
      </SignedInOnly>
    </FormScreen>
  )
}
