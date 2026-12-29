import type { AudioResponse } from '@gbfm/api/audio'
import { useRouter } from 'expo-router'
import { memo, useEffect, useMemo } from 'react'
import { Alert } from 'react-native'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { HeaderOverflowMenu, type MenuItem } from '@/components/OverflowMenu'
import { FavoriteStatus, TrackFavorite } from '@/favorites/favoriteState'
import { useTrackFavorite } from '@/favorites/useTrackFavorite'
import { haptics } from '@/feedback/haptics'
import { signInFor } from '@/navigation/loginIntent'
import { routes } from '@/navigation/routes'

import { libraryAction } from './libraryAction'
import { shareMix } from './sharing'

const StableMenu = memo(HeaderOverflowMenu)

type Mix = typeof AudioResponse.Type

const useLibraryItem = (mix: Mix): MenuItem => {
  const router = useRouter()
  const { favorite, press, notice } = useTrackFavorite(mix)
  const { title, disabled, needsSignIn } = libraryAction(favorite)

  const saveFailed =
    notice !== null &&
    TrackFavorite.$is('SignedIn')(favorite) &&
    FavoriteStatus.$is('SaveFailed')(favorite.status)

  useEffect(() => {
    if (saveFailed)
      Alert.alert('Your Library did not update', 'Check your connection and try again.')
  }, [saveFailed])

  return useMemo(
    () => ({
      title,
      disabled,
      onPress: () => {
        if (needsSignIn) {
          router.push(signInFor({ kind: 'mix-save', slug: mix.slug }))

          return
        }

        void haptics.tap()
        press()
      },
    }),
    [disabled, needsSignIn, press, router, title, mix.slug],
  )
}

function MixMenuItems({
  mix,
  show,
  library,
}: {
  readonly mix: Mix
  readonly show: { readonly slug: string; readonly title: string } | null | undefined
  readonly library?: MenuItem
}) {
  const router = useRouter()
  const { enqueue } = useNowPlaying()

  const items = useMemo((): ReadonlyArray<MenuItem> => {
    const queue = { title: 'Add to queue', onPress: () => enqueue(mix) }
    const share = { title: 'Share', onPress: () => shareMix(mix) }

    const djs = (mix.creators ?? []).flatMap(({ name, username }) =>
      username ? [{ title: `Go to ${name}`, onPress: () => router.push(routes.dj(username)) }] : [],
    )

    const toShow = show
      ? [{ title: `Go to ${show.title}`, onPress: () => router.push(routes.show(show)) }]
      : []

    return library ? [library, queue, share, ...toShow, ...djs] : [queue, ...toShow, ...djs]
  }, [enqueue, library, mix, router, show])

  return <StableMenu items={items} />
}

function PublishedMixMenu(props: Parameters<typeof MixMenuItems>[0]) {
  const library = useLibraryItem(props.mix)

  return <MixMenuItems {...props} library={library} />
}

export function MixMenu(props: Parameters<typeof MixMenuItems>[0]) {
  return props.mix.draft ? <MixMenuItems {...props} /> : <PublishedMixMenu {...props} />
}
