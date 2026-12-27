import type { MicroPostNeighboursResponse } from '@gbfm/api/navigation'

import type { MenuItem } from '@/components/OverflowMenu'

import { nextUnread } from './readerState'

export const jumpMenu = ({
  navigation,
  failed,
  busy,
  newerUnread,
  returnSlug,
  onGo,
  onLatest,
  onRandom,
  onMonth,
  onReset,
  onRetry,
}: {
  readonly navigation: MicroPostNeighboursResponse | null
  readonly failed: boolean
  readonly busy: boolean
  readonly newerUnread: boolean
  readonly returnSlug: string | null
  readonly onGo: (slug: string) => void
  readonly onLatest: () => void
  readonly onRandom: () => void
  readonly onMonth: () => void
  readonly onReset: () => void
  readonly onRetry: () => void
}): ReadonlyArray<MenuItem> => {
  const target = nextUnread(navigation)
  const caughtUp = target.kind === 'caught-up'

  const unread: MenuItem =
    'slug' in target
      ? { title: 'Next unread', disabled: busy, onPress: () => onGo(target.slug) }
      : failed && !navigation
        ? { title: 'Check for unread again', onPress: onRetry }
        : { title: caughtUp ? 'All caught up' : 'Next unread', disabled: true, onPress: () => {} }

  return [
    unread,
    { title: newerUnread ? 'Latest, new tweets' : 'Latest', disabled: busy, onPress: onLatest },
    ...(returnSlug
      ? [{ title: 'Back to your place', disabled: busy, onPress: () => onGo(returnSlug) }]
      : []),
    { title: 'Surprise me', disabled: busy || caughtUp || !navigation, onPress: onRandom },
    { title: 'Visit a month', disabled: busy, onPress: onMonth },
    { title: 'Reset reading history', destructive: true, disabled: busy, onPress: onReset },
  ]
}
