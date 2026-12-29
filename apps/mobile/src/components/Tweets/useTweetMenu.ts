import { hasMinRole } from '@gbfm/core/roles'
import { useRouter } from 'expo-router'

import type { Tweet } from '@/api/tweets'
import type { MenuItem } from '@/components/OverflowMenu'
import { routes } from '@/navigation/routes'
import { useAuthStore } from '@/store/auth'

export function useTweetMenu() {
  const router = useRouter()
  const user = useAuthStore((auth) => auth.user)

  return (tweet: Pick<Tweet, 'slug' | 'creators'>): ReadonlyArray<MenuItem> =>
    user &&
    (hasMinRole(user.role, 'admin') || tweet.creators?.some((creator) => creator.id === user.id))
      ? [
          {
            title: 'Edit tweet',
            onPress: () => router.push({ pathname: routes.compose, params: { edit: tweet.slug } }),
          },
        ]
      : []
}
