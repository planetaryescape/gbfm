import { expect, test } from 'vitest'

import { readerJumpSession } from './readerJumpSession'

test('reader jumps belong to the focused tweet and session and reject concurrent actions', () => {
  const session = readerJumpSession('first-tweet', 'first-session')

  expect(session.start('random')).toBeNull()
  const blur = session.focus()
  const request = session.start('random')

  if (!request) throw new Error('Expected a focused jump')
  expect(request.current).toBe('first-tweet')
  expect(request.sessionToken).toBe('first-session')
  expect(session.start('random')).toBeNull()
  expect(session.accepts(request.controller)).toBe(true)
  blur()
  expect(request.controller.signal.aborted).toBe(true)
  expect(session.accepts(request.controller)).toBe(false)
  expect(session.finish(request.controller)).toBe(false)
  expect(session.start('random')).toBeNull()

  session.focus()
  const next = session.start('random')

  if (!next) throw new Error('Expected a fresh jump on refocus')
  expect(session.accepts(request.controller)).toBe(false)
  expect(session.finish(request.controller)).toBe(false)
  expect(session.accepts(next.controller)).toBe(true)
  expect(session.finish(next.controller)).toBe(true)
  expect(session.accepts(next.controller)).toBe(false)
})

test('tweet or account replacement cancels the previous jump and keeps the new request independent', () => {
  const previous = readerJumpSession('first-tweet', 'first-session')
  const blur = previous.focus()
  const pending = previous.start('random')

  if (!pending) throw new Error('Expected the first jump')
  blur()
  const next = readerJumpSession('second-tweet', 'second-session')
  next.focus()
  const request = next.start('random')

  if (!request) throw new Error('Expected the replacement jump')
  expect(pending.controller.signal.aborted).toBe(true)
  expect(previous.start('random')).toBeNull()
  expect(next.accepts(pending.controller)).toBe(false)
  expect(next.finish(pending.controller)).toBe(false)
  expect(request).toMatchObject({ current: 'second-tweet', sessionToken: 'second-session' })
  expect(next.accepts(request.controller)).toBe(true)

  const empty = readerJumpSession(null, null)
  empty.focus()
  expect(empty.start('random')).toBeNull()
})

test('empty-current reset stays focused, exclusive and cancellable while random needs a tweet', () => {
  const session = readerJumpSession(null, 'session')
  expect(session.start('reset')).toBeNull()
  const blur = session.focus()

  expect(session.start('random')).toBeNull()
  const request = session.start('reset')

  if (!request) throw new Error('Expected an empty-current reset')
  expect(request).toMatchObject({ current: null, sessionToken: 'session' })
  expect(session.accepts(request.controller)).toBe(true)
  expect(session.start('reset')).toBeNull()
  expect(session.start('random')).toBeNull()
  blur()
  expect(request.controller.signal.aborted).toBe(true)
  expect(session.accepts(request.controller)).toBe(false)
  expect(session.finish(request.controller)).toBe(false)

  session.focus()
  const next = session.start('reset')

  if (!next) throw new Error('Expected a fresh reset after refocus')
  expect(session.accepts(next.controller)).toBe(true)
  expect(session.finish(next.controller)).toBe(true)
  expect(session.accepts(next.controller)).toBe(false)
})
