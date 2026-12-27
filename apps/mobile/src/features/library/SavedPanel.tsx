import { useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'
import { useRouter } from 'expo-router'
import { View } from 'react-native'

import type { SavedMusic } from '@/api/savedMusic'
import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { EmptyState } from '@/components/MessageState'
import { MixRow } from '@/components/MixRow'
import { SectionTitle } from '@/components/SectionTitle'
import { ShowCard } from '@/components/ShowCard'
import { routes } from '@/navigation/routes'
import { mixesAtom } from '@/store/atoms/mixes'

import type { AccountData } from './accountData'
import { AccountDataView } from './AccountDataView'
import { CarryOnSection } from './CarryOnSection'
import { OtherAudioRow } from './OtherAudioRow'

function SavedMixes({ mixes }: { readonly mixes: SavedMusic['mixes'] }) {
  const router = useRouter()
  const published = useAtomValue(mixesAtom)
  const known = AsyncResult.isSuccess(published) ? published.value : []
  const byId = new Map(known.map((mix) => [mix.id, mix]))

  return (
    <View>
      <SectionTitle>Mixes</SectionTitle>
      {mixes.map((mix) => (
        <MixRow
          key={mix.id}
          mix={byId.get(mix.id) ?? { title: mix.title, content: '' }}
          onPress={() => router.push(routes.mix(mix.slug))}
        />
      ))}
    </View>
  )
}

function FollowedShows({ shows }: { readonly shows: SavedMusic['shows'] }) {
  const router = useRouter()

  if (shows?.length === 0) return null

  return (
    <View>
      <SectionTitle>Shows you follow</SectionTitle>
      {shows ? (
        <View style={{ gap: 8 }}>
          {shows.map((show) => (
            <ShowCard key={show.id} show={show} onPress={() => router.push(routes.show(show))} />
          ))}
        </View>
      ) : (
        <AppText tone='dim'>Your shows did not load. Pull down to try again.</AppText>
      )}
    </View>
  )
}

function SavedSections({ music }: { readonly music: SavedMusic }) {
  const router = useRouter()
  const { mixes, otherAudio, shows } = music

  if (mixes.length === 0 && otherAudio.length === 0 && shows?.length === 0)
    return (
      <EmptyState
        title='Nothing saved yet'
        detail='Mixes you save and shows you follow are kept here.'>
        <Button label='Browse mixes' variant='primary' onPress={() => router.push(routes.mixes)} />
      </EmptyState>
    )

  return (
    <>
      {mixes.length > 0 ? <SavedMixes mixes={mixes} /> : null}
      {otherAudio.length > 0 ? (
        <View>
          <SectionTitle>Other audio</SectionTitle>
          {otherAudio.map((audio) => (
            <OtherAudioRow key={audio.id} audio={audio} />
          ))}
        </View>
      ) : null}
      <FollowedShows shows={shows} />
    </>
  )
}

export function SavedPanel({
  saved,
}: {
  readonly saved: { readonly data: AccountData<SavedMusic>; readonly refresh: () => void }
}) {
  return (
    <>
      <CarryOnSection />
      <AccountDataView data={saved.data} onRetry={saved.refresh}>
        {(music) => <SavedSections music={music} />}
      </AccountDataView>
    </>
  )
}
