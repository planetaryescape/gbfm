import { expect, test } from 'vitest'

import { publishedOnly } from './publicContent'

test('public cache inputs exclude drafts without altering published order', () => {
  const items = [
    { id: 'one', draft: false },
    { id: 'private', draft: true },
    { id: 'two', draft: false },
  ]

  expect(publishedOnly(items)).toEqual([items[0], items[2]])
})
