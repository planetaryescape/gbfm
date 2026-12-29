import type { Href } from 'expo-router'

import { routes } from '@/navigation/routes'

type PlayerLink = { readonly title: string; readonly href: Href }

export type PlayerLinks = {
  readonly shareUrl: string | null
  readonly pages: ReadonlyArray<PlayerLink>
}

type MixDetail = {
  readonly draft: boolean
  readonly show?: { readonly slug: string; readonly title: string } | null | undefined
  readonly creators?:
    | ReadonlyArray<{ readonly name: string; readonly username: string | null }>
    | undefined
}

export const playerLinks = ({
  track,
  detail,
  isPrivate,
}: {
  readonly track: { readonly type: string; readonly slug: string }
  readonly detail: MixDetail | null
  readonly isPrivate: boolean
}): PlayerLinks => {
  if (isPrivate || detail?.draft || track.type !== 'mix') return { shareUrl: null, pages: [] }

  const show = detail?.show

  return {
    shareUrl: `https://goosebumps.fm/mixes/${encodeURIComponent(track.slug)}`,
    pages: [
      { title: 'Go to mix', href: routes.mix(track.slug) },
      ...(show ? [{ title: `Go to ${show.title}`, href: routes.show(show) }] : []),
      ...(detail?.creators ?? []).flatMap(({ name, username }) =>
        username && name !== show?.title
          ? [{ title: `Go to ${name}`, href: routes.dj(username) }]
          : [],
      ),
    ],
  }
}
