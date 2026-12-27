import { expect, test } from 'vitest'

import { showTitleForIdentity } from './showTitle'

test('private show headers disappear immediately on signout, account change, or stale response', () => {
  const loaded = {
    identity: 'owner',
    sessionToken: 'fixture-token',
    slug: 'draft',
    title: 'Private show',
    draft: true,
  }

  expect(showTitleForIdentity(undefined, 'draft', 'owner', 'fixture-token', loaded)).toBe(
    'Private show · Draft',
  )
  expect(showTitleForIdentity(undefined, 'draft', null, null, loaded)).toBe('')
  expect(showTitleForIdentity(undefined, 'draft', 'other', 'other-token', loaded)).toBe('')
  expect(showTitleForIdentity(undefined, 'another', 'owner', 'fixture-token', loaded)).toBe('')
  expect(showTitleForIdentity('Published show', 'public', null, null, loaded)).toBe(
    'Published show',
  )
})
