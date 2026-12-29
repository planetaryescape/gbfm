import { describe, expect, test } from 'vitest'

import type { Reminder } from '@/api/reminders'

import { carryOnFrom } from './carryOn'
import { musicLinkFrom } from './musicLink'
import { PilePreview, pilePreviewFrom } from './pilePreview'
import { canChange, groupReminders } from './reminderGroups'
import {
  initialReminderDate,
  isPastReminderDate,
  nextReleaseMorning,
  reminderInputFrom,
  requestFor,
} from './reminderInput'

const reminder = (id: string, date: string, change: Partial<Reminder> = {}): Reminder => ({
  id,
  userId: 'listener',
  musicTitle: id,
  artistName: 'Artist',
  musicUrl: 'https://example.com/music',
  albumCoverUrl: null,
  reminderDate: date,
  notes: null,
  status: 'pending',
  isSent: false,
  commandRevision: 1,
  dispatchState: 'open',
  createdAt: date,
  updatedAt: date,
  ...change,
})

describe('Library inputs and ordering', () => {
  test('reads a shared or bare link without accepting credentials or non-web schemes', () => {
    expect(musicLinkFrom('Listen here https://open.spotify.com/album/123 now')).toBe(
      'https://open.spotify.com/album/123',
    )
    expect(musicLinkFrom('open.spotify.com/album/123')).toBe('https://open.spotify.com/album/123')

    for (const value of [
      '',
      'spotify:album:123',
      'https://name:password@example.com/music',
      'file:///music',
    ])
      expect(musicLinkFrom(value)).toBeNull()
  })

  test('distinguishes an unsupported link, a single URL title and a named playlist entry', () => {
    expect(pilePreviewFrom({ items: [], warnings: ['Unsupported'] })).toEqual(
      PilePreview.Unsupported({ reason: 'Unsupported' }),
    )
    expect(
      pilePreviewFrom({
        items: [{ url: 'https://example.com/mix', title: 'https://example.com/mix' }],
        warnings: [],
      })._tag,
    ).toBe('Mix')
    expect(
      pilePreviewFrom({
        items: [{ url: 'https://example.com/mix', title: 'One entry' }],
        warnings: ['Snapshot'],
      })._tag,
    ).toBe('Playlist')
  })

  test('shows the latest three existing positions, excluding barely started and unknown mixes', () => {
    const mixes = ['old', 'recent', 'newest', 'short', 'middle'].map((id) => ({ id }))

    const positions = new Map([
      ['old', { position: 61, updatedAt: 1 }],
      ['recent', { position: 600, updatedAt: 4 }],
      ['newest', { position: 60, updatedAt: 5 }],
      ['short', { position: 59, updatedAt: 7 }],
      ['middle', { position: 100, updatedAt: 3 }],
      ['unknown', { position: 900, updatedAt: 8 }],
    ])

    expect(carryOnFrom(mixes, positions).map(({ mix }) => mix.id)).toEqual([
      'newest',
      'recent',
      'middle',
    ])
  })

  test('orders upcoming reminders soonest first, then past reminders without cancelled items', () => {
    const loadedAt = Date.parse('2027-01-02T09:00:00Z')

    const entries = [
      reminder('later', '2027-02-01T09:00:00Z'),
      reminder('past', '2027-01-01T09:00:00Z'),
      reminder('soon', '2027-01-03T09:00:00Z'),
      reminder('now', '2027-01-02T09:00:00Z'),
      reminder('locked future', '2027-01-05T09:00:00Z', { dispatchState: 'fenced' }),
      reminder('cancelled', '2027-01-04T09:00:00Z', { dispatchState: 'cancelled' }),
    ]

    const grouped = groupReminders({ reminders: entries, loadedAt })
    expect(grouped.upcoming.map(({ id }) => id)).toEqual(['soon', 'locked future', 'later'])
    expect(grouped.outNow.map(({ id }) => id)).toEqual(['now', 'past'])

    for (const change of [
      { dispatchState: 'fenced' },
      { dispatchState: 'accepted' },
      { isSent: true },
      { commandRevision: Number.MAX_SAFE_INTEGER },
    ] satisfies ReadonlyArray<Partial<Reminder>>)
      expect(canChange(reminder('locked', '2027-01-03T09:00:00Z', change))).toBe(false)
  })

  test('normalizes reminder fields and reuses a request identity only for the same command', () => {
    const input = reminderInputFrom({
      link: 'example.com/music',
      details: { title: ' Record ', artist: ' Artist ', artworkUrl: null },
      date: new Date('2027-01-08T09:00:00Z'),
      notes: ' Remember this ',
    })

    expect(input).toEqual({
      musicTitle: 'Record',
      artistName: 'Artist',
      musicUrl: 'https://example.com/music',
      reminderDate: '2027-01-08T09:00:00.000Z',
      notes: 'Remember this',
      albumCoverUrl: undefined,
    })

    if (!input) throw new Error('Expected valid input')

    for (const artworkUrl of ['', '   '])
      expect(
        reminderInputFrom({
          link: 'example.com/music',
          details: { title: 'Record', artist: 'Artist', artworkUrl },
          date: new Date('2027-01-08T09:00:00Z'),
          notes: '',
        })?.albumCoverUrl,
      ).toBeUndefined()
    expect(
      reminderInputFrom({
        link: 'example.com/music',
        details: {
          title: 'Record',
          artist: 'Artist',
          artworkUrl: ' https://fixture.test/art.jpg ',
        },
        date: new Date('2027-01-08T09:00:00Z'),
        notes: '',
      })?.albumCoverUrl,
    ).toBe('https://fixture.test/art.jpg')
    const first = requestFor(null, input, () => 'first')
    expect(requestFor(first, { ...input }, () => 'wrong')).toBe(first)
    expect(requestFor(first, { ...input, notes: 'Changed' }, () => 'next').requestId).toBe('next')
    expect(
      reminderInputFrom({
        link: 'example.com/music',
        details: { title: 'Record', artist: '', artworkUrl: null },
        date: new Date(),
        notes: '',
      }),
    ).toBeNull()
    expect(
      reminderInputFrom({
        link: 'example.com/music',
        details: { title: 'Record', artist: 'Artist', artworkUrl: null },
        date: new Date('invalid'),
        notes: '',
      }),
    ).toBeNull()
  })

  test('defaults to the next Friday morning in local time, including when today is Friday', () => {
    expect(nextReleaseMorning(new Date(2027, 0, 7, 15))).toEqual(new Date(2027, 0, 8, 9))
    expect(nextReleaseMorning(new Date(2027, 0, 8, 10))).toEqual(new Date(2027, 0, 15, 9))
  })

  test('keeps a saved date for edits, even when past, and rejects newly selected past dates', () => {
    const now = new Date(2027, 0, 8, 10)
    const past = new Date(2027, 0, 1, 9)
    const future = new Date(2027, 0, 9, 9)

    expect(initialReminderDate(null, now)).toEqual(new Date(2027, 0, 15, 9))
    expect(initialReminderDate(past, now)).toBe(past)
    expect(initialReminderDate(future, now)).toBe(future)
    expect(isPastReminderDate(new Date(now.getTime()), now, null)).toBe(true)
    expect(isPastReminderDate(past, now, past)).toBe(false)
    expect(isPastReminderDate(new Date(2027, 0, 1, 10), now, past)).toBe(true)
    expect(isPastReminderDate(future, now, past)).toBe(false)
  })
})
