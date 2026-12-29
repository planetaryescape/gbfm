import { Stack, useLocalSearchParams, useRouter } from 'expo-router'
import { useState } from 'react'

import { addToPile, previewPileLink } from '@/api/pile'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { SignInPrompt } from '@/components/SignInPrompt'
import { TextField } from '@/components/TextField'
import { useSession, type Session } from '@/store/useSession'

import { FormActions, FormScreen } from './FormScreen'
import { pileData } from './libraryData'
import { musicLinkFrom } from './musicLink'
import { pilePreviewFrom, type PilePreview } from './pilePreview'
import { useAccountData } from './useAccountData'
import { useLibraryFailure } from './useLibraryFailure'
import { useSubmit } from './useSubmit'

function AddPileEntry({ session }: { readonly session: Session }) {
  const router = useRouter()
  const params = useLocalSearchParams<{ url?: string; title?: string }>()
  const pile = useAccountData(pileData, session)
  const showFailure = useLibraryFailure()
  const { busy, submit } = useSubmit(session)
  const [text, setText] = useState(params.url ?? '')
  const [title, setTitle] = useState(params.title ?? '')

  const [preview, setPreview] = useState<{
    readonly link: string
    readonly value: PilePreview
  } | null>(null)

  const link = musicLinkFrom(text)
  const result = preview?.link === link ? preview.value : null

  const items =
    result?._tag === 'Playlist'
      ? result.items
      : result?._tag === 'Mix' && title.trim()
        ? [{ url: result.url, title: title.trim() }]
        : []

  const save = () =>
    submit(addToPile(session.token, items), {
      onSuccess: () => {
        void pile.reload()
        router.back()
      },
      onFailure: showFailure,
    })

  return (
    <FormScreen>
      <Stack.Screen options={{ title: 'Add to your pile' }} />
      <FormActions
        busy={busy}
        canSave={items.length > 0}
        onCancel={() => router.back()}
        onSave={save}
      />
      <TextField
        label='Link'
        value={text}
        onChangeText={setText}
        autoFocus
        autoCapitalize='none'
        autoCorrect={false}
        keyboardType='url'
        maxLength={2048}
        placeholder='Paste a mix or Spotify playlist link'
      />
      <AppText tone='dim'>
        Keep music from YouTube, SoundCloud, Mixcloud or Spotify. Playlist links add a snapshot of
        up to 200 entries.
      </AppText>
      <Button
        label={busy ? 'Please wait' : 'Check link'}
        disabled={!link || busy}
        onPress={() => {
          if (!link) return
          const checked = link
          submit(previewPileLink(session.token, checked), {
            onSuccess: (answer) => setPreview({ link: checked, value: pilePreviewFrom(answer) }),
            onFailure: showFailure,
          })
        }}
      />
      {result?._tag === 'Unsupported' ? (
        <AppText tone='error'>
          {result.reason ??
            'This link is not supported. Try a direct link from one of the services above.'}
        </AppText>
      ) : null}
      {result?._tag === 'Mix' ? (
        <TextField
          label='Title'
          value={title}
          onChangeText={setTitle}
          maxLength={300}
          placeholder='Give this mix a name'
        />
      ) : null}
      {result?._tag === 'Playlist' ? (
        <>
          <AppText variant='section'>{result.items.length} entries to add</AppText>
          {Array.from(new Set(result.warnings)).map((warning) => (
            <AppText key={warning} tone='dim'>
              {warning}
            </AppText>
          ))}
          {result.items.map((item) => (
            <AppText key={item.url}>{item.title}</AppText>
          ))}
        </>
      ) : null}
      <AppText variant='supporting' tone='dim'>
        New entries are private. You can choose to publish an entry and its notes later.
      </AppText>
    </FormScreen>
  )
}

export function NewPileEntryScreen() {
  const session = useSession()

  return session ? (
    <AddPileEntry key={session.identity} session={session} />
  ) : (
    <FormScreen>
      <SignInPrompt title='Keep a listening pile' detail='Sign in to save music for later.' />
    </FormScreen>
  )
}
