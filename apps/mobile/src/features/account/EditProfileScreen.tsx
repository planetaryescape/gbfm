import { Effect } from 'effect'
import { File } from 'expo-file-system'
import { useRouter } from 'expo-router'
import { useState } from 'react'

import { loadProfile, type Profile, saveProfile, signedInConnection } from '@/api/account'
import { ResultView } from '@/components/ResultView'
import { SettingsRow, SettingsSection } from '@/components/SettingsGroup'
import { TextField } from '@/components/TextField'
import { routes } from '@/navigation/routes'
import { useLoginSubmission } from '@/store/useLoginSubmission'
import type { Session } from '@/store/useSession'

import { FormError } from './FormMessage'
import { FormScreen } from './FormScreen'
import { HeaderCancel, HeaderSave } from './HeaderAction'
import { profileChanges, profileDraft, profileDraftError } from './profileDraft'
import { ProfileLinks } from './ProfileLinks'
import { ProfilePhoto } from './ProfilePhoto'
import { SignedInOnly } from './SignedInOnly'
import { useAccountData } from './useAccountData'
import { useClose } from './useClose'
import { useUpdateSessionUser } from './useUpdateSessionUser'

function ProfileForm({
  profile,
  session,
  onDone,
}: {
  readonly profile: Profile
  readonly session: Session
  readonly onDone: () => void
}) {
  const [draft, setDraft] = useState(() => profileDraft(profile))
  const [photo, setPhoto] = useState<string | null>(null)
  const [invalid, setInvalid] = useState<string | null>(null)
  const { busy, error, submit } = useLoginSubmission()
  const updateSessionUser = useUpdateSessionUser()
  const router = useRouter()
  const changes = profileChanges(profile, draft)
  const problem = profileDraftError(profile, draft)
  const changed = photo !== null || problem !== null || Object.keys(changes).length > 0

  const save = () => {
    setInvalid(problem)

    if (problem) return
    void submit(
      signedInConnection(session.token).pipe(
        Effect.flatMap((connection) =>
          saveProfile(connection, {
            ...changes,
            ...(photo ? { avatar: new File(photo) } : null),
          }),
        ),
        Effect.tap(updateSessionUser),
      ),
      onDone,
    )
  }

  return (
    <>
      <HeaderSave busy={busy} disabled={!changed} onPress={save} />
      <ProfilePhoto
        name={profile.name}
        saved={profile.avatarUrl}
        picked={photo}
        onPick={setPhoto}
      />
      <TextField
        label='Username'
        value={draft.username}
        onChangeText={(username) => setDraft({ ...draft, username })}
        autoCapitalize='none'
        autoComplete='username-new'
        autoCorrect={false}
        maxLength={30}
      />
      <TextField
        label='Bio'
        value={draft.bio}
        onChangeText={(bio) => setDraft({ ...draft, bio })}
        maxLength={500}
        multiline
      />
      <ProfileLinks links={draft.links} onChange={(links) => setDraft({ ...draft, links })} />
      <FormError message={invalid && problem ? problem : error} />
      <SettingsSection>
        <SettingsRow title='Email and password' onPress={() => router.push(routes.signInDetails)} />
      </SettingsSection>
    </>
  )
}

function EditProfile({
  session,
  onDone,
}: {
  readonly session: Session
  readonly onDone: () => void
}) {
  const { result, refresh } = useAccountData(session.token, loadProfile)

  return (
    <ResultView result={result} onRetry={refresh}>
      {(profile) => <ProfileForm profile={profile} session={session} onDone={onDone} />}
    </ResultView>
  )
}

export function EditProfileScreen() {
  const close = useClose()

  return (
    <FormScreen>
      <HeaderCancel onPress={close} />
      <SignedInOnly detail='Your profile belongs to your account.'>
        {(session) => <EditProfile session={session} onDone={close} />}
      </SignedInOnly>
    </FormScreen>
  )
}
