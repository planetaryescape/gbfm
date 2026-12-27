import { Effect } from 'effect'
import { useState } from 'react'

import {
  type EmailChoice,
  type EmailPreferences,
  loadEmailPreferences,
  saveEmailPreference,
  signedInConnection,
} from '@/api/account'
import { ResultView } from '@/components/ResultView'
import { SettingsSection, SettingsToggle } from '@/components/SettingsGroup'
import { useLoginSubmission } from '@/store/useLoginSubmission'
import type { Session } from '@/store/useSession'

import { FormError } from './FormMessage'
import { FormScreen } from './FormScreen'
import { HeaderBack } from './HeaderAction'
import { SignedInOnly } from './SignedInOnly'
import { useAccountData } from './useAccountData'
import { useClose } from './useClose'

const choices: ReadonlyArray<{ readonly name: EmailChoice; readonly title: string }> = [
  { name: 'mixReleaseEnabled', title: 'New mixes' },
  { name: 'promotionalEnabled', title: 'News and offers' },
  { name: 'systemEnabled', title: 'Account messages' },
]

function EmailChoices({
  initial,
  session,
}: {
  readonly initial: EmailPreferences
  readonly session: Session
}) {
  const [saved, setSaved] = useState(initial)
  const [moved, setMoved] = useState<{ name: EmailChoice; value: boolean } | null>(null)
  const { busy, error, submit } = useLoginSubmission()
  const shown = busy && moved ? { ...saved, [moved.name]: moved.value } : saved
  const stopped = shown.globalUnsubscribe

  const change = (name: EmailChoice) => (value: boolean) => {
    if (busy) return
    setMoved({ name, value })
    void submit(
      signedInConnection(session.token).pipe(
        Effect.flatMap((connection) => saveEmailPreference(connection, name, value)),
        Effect.tap((preferences) => Effect.sync(() => setSaved(preferences))),
      ),
      () => undefined,
    )
  }

  return (
    <>
      <SettingsSection>
        {choices.map(({ name, title }) => (
          <SettingsToggle
            key={name}
            title={title}
            value={shown[name] && !stopped}
            disabled={stopped || busy}
            onChange={change(name)}
          />
        ))}
      </SettingsSection>
      <SettingsSection>
        <SettingsToggle
          title='Stop all emails'
          value={stopped}
          disabled={busy}
          onChange={change('globalUnsubscribe')}
        />
      </SettingsSection>
      <FormError message={error} />
    </>
  )
}

function Emails({ session }: { readonly session: Session }) {
  const { result, refresh } = useAccountData(session.token, loadEmailPreferences)

  return (
    <ResultView result={result} onRetry={refresh}>
      {(preferences) => <EmailChoices initial={preferences} session={session} />}
    </ResultView>
  )
}

export function EmailsScreen() {
  const close = useClose()

  return (
    <FormScreen>
      <HeaderBack onPress={close} />
      <SignedInOnly detail='Your email choices belong to your account.'>
        {(session) => <Emails session={session} />}
      </SignedInOnly>
    </FormScreen>
  )
}
