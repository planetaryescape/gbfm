import { Stack, useRouter } from 'expo-router'
import { memo, useMemo } from 'react'
import { Platform, View } from 'react-native'

import type { ShowSummary } from '@/api/showDetail'
import type { ShowEpisode } from '@/api/shows'
import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { GlassPill } from '@/components/GlassButton'
import { HeaderOverflowMenu, OverflowMenu, type MenuItem } from '@/components/OverflowMenu'
import { routes } from '@/navigation/routes'

import { shareShow } from './sharing'
import { useShowFollowing } from './useShowFollowing'

type HeaderProps = {
  readonly items: ReadonlyArray<MenuItem>
  readonly following: boolean
  readonly busy: boolean
  readonly unavailable: boolean
  readonly onToggle: () => void
}

const StableMenu = memo(HeaderOverflowMenu)

const FollowHeader = memo(function FollowHeader({
  items,
  following,
  busy,
  unavailable,
  onToggle,
}: HeaderProps) {
  const label = unavailable ? 'Retry follow status' : following ? 'Following' : 'Follow'

  if (Platform.OS !== 'ios')
    return (
      <Stack.Screen
        options={{
          headerRight: () => (
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <GlassPill label={label} selected={following} disabled={busy} onPress={onToggle} />
              <OverflowMenu items={items} />
            </View>
          ),
        }}
      />
    )

  return (
    <Stack.Toolbar placement='right'>
      <Stack.Toolbar.Button
        separateBackground
        selected={following}
        disabled={busy}
        accessibilityLabel={label}
        onPress={onToggle}>
        {label}
      </Stack.Toolbar.Button>
      <Stack.Toolbar.Menu icon='ellipsis' accessibilityLabel='More' separateBackground>
        {items.map(({ title, onPress }) => (
          <Stack.Toolbar.MenuAction key={title} onPress={onPress}>
            {title}
          </Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  )
})

function PublishedShowMenu({
  show,
  items,
}: {
  readonly show: ShowSummary
  readonly items: ReadonlyArray<MenuItem>
}) {
  const { following, busy, unavailable, toggle } = useShowFollowing(show.id, show.title, show.slug)

  return (
    <FollowHeader
      items={items}
      following={following}
      busy={busy}
      unavailable={unavailable}
      onToggle={toggle}
    />
  )
}

export function ShowMenu({
  show,
  episodes,
}: {
  readonly show: ShowSummary
  readonly episodes: ReadonlyArray<ShowEpisode> | null
}) {
  const router = useRouter()
  const { playAll, enqueueAll } = useNowPlaying()

  const items = useMemo((): ReadonlyArray<MenuItem> => {
    const listening = episodes?.length
      ? [
          {
            title: 'Play all',
            onPress: () => {
              playAll(episodes)
              router.push(routes.player)
            },
          },
          { title: 'Add all to queue', onPress: () => enqueueAll(episodes) },
        ]
      : []

    const share = show.draft ? [] : [{ title: 'Share', onPress: () => shareShow(show) }]

    const hosts = (show.hosts ?? []).flatMap(({ name, username }) =>
      username ? [{ title: `Go to ${name}`, onPress: () => router.push(routes.dj(username)) }] : [],
    )

    return [...listening, ...share, ...hosts]
  }, [enqueueAll, episodes, playAll, router, show])

  if (!show.draft) return <PublishedShowMenu show={show} items={items} />

  return items.length > 0 ? <StableMenu items={items} /> : null
}
