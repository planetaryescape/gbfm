import { Effect } from 'effect'
import { type Href, useRouter } from 'expo-router'
import { Platform, Share } from 'react-native'

import type { MenuItem } from '@/components/OverflowMenu'
import { TrackFavorite } from '@/favorites/favoriteState'
import { useTrackFavorite } from '@/favorites/useTrackFavorite'
import { signInFor } from '@/navigation/loginIntent'
import { routes } from '@/navigation/routes'
import { useClearAuth } from '@/store/auth'

import { playerLinks } from './playerLinks'
import { needsSignIn, saveActionFor } from './saveAction'
import { useCollapsePlayer } from './useCollapsePlayer'
import type { PlayerMix } from './usePlayerMix'

const share = (url: string) => {
  void Share.share(Platform.OS === 'ios' ? { url } : { message: url }).catch(() => {
    Effect.runFork(Effect.logError('Unable to open the share sheet'))
  })
}

export function usePlayerMenu(mix: PlayerMix) {
  const router = useRouter()
  const collapse = useCollapsePlayer()
  const clearAuth = useClearAuth()
  const { favorite, press, notice } = useTrackFavorite(mix.track)
  const { shareUrl, pages } = playerLinks(mix)
  const save = saveActionFor(favorite)

  const openPage = (href: Href) => {
    collapse()
    router.push(href)
  }

  const pressSave = () => {
    if (!needsSignIn(favorite)) return press()

    if (TrackFavorite.$is('SignedIn')(favorite))
      void Effect.runPromise(clearAuth().pipe(Effect.ignore))

    router.push(signInFor({ kind: 'player-save' }))
  }

  const items: ReadonlyArray<MenuItem> = [
    ...(!mix.isPrivate ? [{ ...save, onPress: pressSave }] : []),
    { title: 'Queue', onPress: () => router.push(routes.queue) },
    ...(shareUrl ? [{ title: 'Share', onPress: () => share(shareUrl) }] : []),
    ...pages.map(({ title, href }) => ({ title, onPress: () => openPage(href) })),
  ]

  return { items, notice }
}
