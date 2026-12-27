import { spotifyEntityFromUrl } from '@gbfm/spotify'
import type { ReactNode } from 'react'
import { Linking } from 'react-native'

import type { TweetMusic } from '@/api/tweets'
import type { MenuItem } from '@/components/OverflowMenu'
import { SpotifyConnectionState, useSpotifyConnection } from '@/spotify/connection'
import { SpotifyEntityController, spotifyControlLabel } from '@/spotify/SpotifyEntityActions'
import { platformLinks } from '@/tweets/platformLinks'

export type MusicPlay = {
  readonly plays: boolean
  readonly label: string
  readonly accessibilityLabel: string
  readonly busy: boolean
  readonly onPress: () => void
}

type MusicControls = {
  readonly play: MusicPlay | null
  readonly menu: ReadonlyArray<MenuItem>
}

export function MusicActions({
  music,
  onNotice,
  children,
}: {
  readonly music: TweetMusic | null
  readonly onNotice: (message: string) => void
  readonly children: (controls: MusicControls) => ReactNode
}) {
  const connection = useSpotifyConnection((state) => state)

  if (!music) return children({ play: null, menu: [] })

  const open = (url: string) =>
    void Linking.openURL(url).then(
      () => onNotice(''),
      () => onNotice("Couldn't open this link. Try again."),
    )

  const links = platformLinks(music.links)
  const [first] = links
  const spotify = music.links.find((link) => link.platform === 'spotify')
  const openItems = links.map(({ label, url }) => ({ title: label, onPress: () => open(url) }))
  const { title } = music.entity

  if (
    spotify &&
    spotifyEntityFromUrl(spotify.url) &&
    SpotifyConnectionState.$is('Connected')(connection)
  )
    return (
      <SpotifyEntityController url={spotify.url} onNotice={onNotice}>
        {({ controls, pending, run }) => {
          const play = controls.find(({ action }) => action === 'play')
          const others = controls.filter(({ action }) => action !== 'play')

          return children({
            play: play
              ? {
                  plays: true,
                  label: spotifyControlLabel(play, pending),
                  accessibilityLabel: `Play ${title} on Spotify`,
                  busy: pending !== null,
                  onPress: () => run('play'),
                }
              : null,
            menu: [
              ...others.map((control) => ({
                title: control.accessibilityLabel,
                disabled: pending !== null,
                onPress: () => run(control.action),
              })),
              ...openItems,
            ],
          })
        }}
      </SpotifyEntityController>
    )

  return children({
    play: first
      ? {
          plays: false,
          label: 'Open',
          accessibilityLabel: `${title}. ${first.label}`,
          busy: false,
          onPress: () => open(first.url),
        }
      : null,
    menu: openItems,
  })
}
