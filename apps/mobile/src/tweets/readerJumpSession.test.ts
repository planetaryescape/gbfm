import { expect, test } from 'vitest'

import { readerJumpSession } from './readerJumpSession'

test('reader jumps belong to the focused tweet and session and reject concurrent actions', () => {
  const session = readerJumpSession('first-tweet', 'first-session')

  expect(session.start()).toBeNull()
  const blur = session.focus()
  const request = session.start()

  if (!request) throw new Error('Expected a focused jump')
  expect(request.current).toBe('first-tweet')
  expect(request.sessionToken).toBe('first-session')
  expect(session.start()).toBeNull()
  expect(session.accepts(request.controller)).toBe(true)
  blur()
  expect(request.controller.signal.aborted).toBe(true)
  expect(session.accepts(request.controller)).toBe(false)
  expect(session.finish(request.controller)).toBe(false)
  expect(session.start()).toBeNull()

  session.focus()
  const next = session.start()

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
  const pending = previous.start()

  if (!pending) throw new Error('Expected the first jump')
  blur()
  const next = readerJumpSession('second-tweet', 'second-session')
  next.focus()
  const request = next.start()

  if (!request) throw new Error('Expected the replacement jump')
  expect(pending.controller.signal.aborted).toBe(true)
  expect(previous.start()).toBeNull()
  expect(next.accepts(pending.controller)).toBe(false)
  expect(next.finish(pending.controller)).toBe(false)
  expect(request).toMatchObject({ current: 'second-tweet', sessionToken: 'second-session' })
  expect(next.accepts(request.controller)).toBe(true)

  const empty = readerJumpSession(null, null)
  empty.focus()
  expect(empty.start()).toBeNull()
})
