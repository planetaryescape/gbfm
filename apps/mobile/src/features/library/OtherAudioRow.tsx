import { Effect } from 'effect'
import { useRouter } from 'expo-router'
import { Alert } from 'react-native'

import { readAudioDetail } from '@/api/audioReader'
import type { SavedAudio } from '@/api/savedMusic'
import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { AppText } from '@/components/AppText'
import { ListRow } from '@/components/ListRow'
import { routes } from '@/navigation/routes'
import { useSession } from '@/store/useSession'

import { useSubmit } from './useSubmit'

export function OtherAudioRow({ audio }: { readonly audio: SavedAudio }) {
  const router = useRouter()
  const { loadAndPlay } = useNowPlaying()
  const { busy, submit } = useSubmit(useSession())

  const listen = () =>
    submit(readAudioDetail(audio.type, audio.slug, null).pipe(Effect.timeout('15 seconds')), {
      onSuccess: (track) => {
        loadAndPlay(track)
        router.push(routes.player)
      },
      onFailure: () => Alert.alert('This did not load', 'Check your connection, then try again.'),
    })

  return (
    <ListRow
      title={audio.title}
      accessibilityLabel={`Listen to ${audio.title}`}
      trailing={
        <AppText variant='supporting' tone='dim'>
          {busy ? 'Loading' : 'Listen'}
        </AppText>
      }
      onPress={listen}
    />
  )
}
