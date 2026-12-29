import { MicroPostNeighboursResponse } from '@gbfm/api/navigation'
import { Schema } from 'effect'
import { expect, test } from 'vitest'

import { jumpMenu } from './jumpMenu'

test('the title menu opens the next unread tweet and keeps navigation failures retryable', () => {
  let opened: string | null = null
  let retried = false

  const options = {
    failed: false,
    busy: false,
    newerUnread: false,
    returnSlug: null,
    onGo: (slug: string) => {
      opened = slug
    },
    onLatest: () => {},
    onRandom: () => {},
    onMonth: () => {},
    onReset: () => {},
    onRetry: () => {
      retried = true
    },
  }

  const navigation = Schema.decodeUnknownSync(MicroPostNeighboursResponse)({
    newer: 'newer',
    older: 'older',
    newerUnread: 'newer',
    olderUnread: 'older',
    seen: true,
    unreadCount: 2,
    timeline: [],
  })

  jumpMenu({ ...options, navigation })[0]?.onPress()
  expect(opened).toBe('older')
  const failed = jumpMenu({ ...options, navigation: null, failed: true })
  expect(failed[0]).toMatchObject({ title: 'Check for unread again' })
  failed[0]?.onPress()
  expect(retried).toBe(true)
  expect(failed.find(({ title }) => title === 'Surprise me')?.disabled).toBe(true)

  const caughtUp = jumpMenu({
    ...options,
    navigation: { ...navigation, olderUnread: null, newerUnread: null, unreadCount: 0 },
  })

  expect(caughtUp[0]).toMatchObject({ title: 'All caught up', disabled: true })
})
