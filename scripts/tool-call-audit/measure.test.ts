import { describe, expect, test } from 'bun:test'

import { measureEvents, parseEvents } from './measure'

const event = (
  identity: string,
  startMs: number | null,
  endMs: number | null,
  overrides: {
    readonly nativeDurationMs?: number | null
    readonly session?: string
    readonly wrapper?: boolean
    readonly waitKind?: 'backend' | 'human' | 'delegated' | 'unknown'
    readonly outcome?: 'success' | 'error' | 'cancelled' | 'unknown'
  } = {},
) => ({
  identity,
  harness: 'fixture-harness',
  machine: 'fixture-machine',
  session: 'fixture-session',
  tool: 'fixture-tool',
  wrapper: false,
  outcome: 'success' as const,
  startMs,
  endMs,
  nativeDurationMs: null,
  ...overrides,
})

describe('tool occupancy accounting', () => {
  test('separates parallel interval sum, session union and native duration', () => {
    const result = measureEvents([
      event('a', 100, 200, { nativeDurationMs: 90 }),
      event('b', 150, 250, { nativeDurationMs: 95 }),
      event('c', 300, 310, { session: 'other-session' }),
      event('wrapper', 100, 500, { wrapper: true }),
      event('a', 100, 200, { nativeDurationMs: 90 }),
    ])

    expect(result).toMatchObject({
      status: 'measured',
      duplicateRecords: 1,
      wrappersExcluded: 1,
      calls: 3,
      measuredIntervals: 3,
      intervalSumMs: 210,
      sessionOccupancySumMs: 160,
      nativeTimedCalls: 2,
      nativeDurationSumMs: 185,
      intervalP50Ms: 100,
      intervalP95Ms: 100,
    })
  })

  test('counts censored and reversed intervals instead of manufacturing timestamps', () => {
    expect(
      measureEvents([
        event('missing-start', null, 200, { nativeDurationMs: 25, outcome: 'error' }),
        event('missing-end', 200, null, { outcome: 'cancelled' }),
        event('both', null, null),
        event('reversed', 300, 200),
        event('negative', -1, 200, { nativeDurationMs: -1 }),
      ]),
    ).toMatchObject({
      status: 'measured',
      measuredIntervals: 0,
      missingStart: 2,
      missingEnd: 2,
      invalidInterval: 2,
      invalidNativeDuration: 1,
      intervalP50Ms: null,
      intervalP95Ms: null,
      nativeDurationSumMs: 25,
      sessionOccupancySumMs: 0,
      outcomes: { success: 3, error: 1, cancelled: 1, unknown: 0 },
    })
  })

  test('does not merge independent sessions with the same local session identifier', () => {
    const first = event('a', 0, 100)
    const second = { ...event('b', 0, 100), machine: 'other-machine' }

    expect(measureEvents([first, second])).toMatchObject({
      status: 'measured',
      sessionOccupancySumMs: 200,
    })
  })

  test('rejects conflicting replicas instead of silently choosing a duration', () => {
    expect(measureEvents([event('a', 0, 100), event('a', 0, 200)])).toEqual({
      status: 'conflicting_identity',
    })
  })

  test('unions unordered, nested, adjacent and zero-duration intervals', () => {
    expect(
      measureEvents([
        event('last', 500, 510),
        event('nested', 20, 40),
        event('zero', 300, 300),
        event('first', 0, 100),
        event('adjacent', 100, 110),
      ]),
    ).toMatchObject({
      status: 'measured',
      intervalSumMs: 140,
      sessionOccupancySumMs: 120,
      intervalP50Ms: 10,
      intervalP95Ms: 100,
    })
  })

  test('deduplicates identical metadata regardless of object field order', () => {
    const original = event('a', 0, 100)
    const { identity, ...rest } = original

    expect(measureEvents([original, { ...rest, identity }])).toMatchObject({
      status: 'measured',
      calls: 1,
      duplicateRecords: 1,
    })
  })

  test('keeps human input, backend work, delegated work and unknown waits separate', () => {
    const result = measureEvents([
      event('human', 0, 1_000, { waitKind: 'human' }),
      event('backend', 10, 20, { waitKind: 'backend' }),
      event('delegated', 10, 50, { waitKind: 'delegated' }),
      event('unclassified', 40, 60),
    ])

    expect(result.status).toBe('measured')

    if (result.status !== 'measured') return

    expect(
      result.occupancyByWaitKind.map(({ kind, calls, intervalSumMs }) => ({
        kind,
        calls,
        intervalSumMs,
      })),
    ).toEqual([
      { kind: 'backend', calls: 1, intervalSumMs: 10 },
      { kind: 'human', calls: 1, intervalSumMs: 1_000 },
      { kind: 'delegated', calls: 1, intervalSumMs: 40 },
      { kind: 'unknown', calls: 1, intervalSumMs: 20 },
    ])
    expect(result.sessionOccupancySumMs).toBe(1_000)
    expect(result.tools.every((tool) => tool.waitKind !== undefined)).toBe(true)
  })
})

describe('metadata boundary', () => {
  test('accepts empty history without invented percentile or duration', () => {
    expect(parseEvents('\n')).toEqual({ status: 'parsed', events: [] })
    expect(measureEvents([])).toMatchObject({
      status: 'measured',
      calls: 0,
      intervalP95Ms: null,
      nativeP50Ms: null,
    })
  })

  test('rejects transcript contents and malformed numbers without echoing source values', () => {
    const valid = event('private-identity', 100, 200)

    expect(parseEvents(JSON.stringify(valid)).status).toBe('parsed')
    expect(parseEvents(`${JSON.stringify(valid)}\n{"input":"credential-canary"}`)).toEqual({
      status: 'invalid_record',
      line: 2,
    })
    expect(parseEvents(JSON.stringify({ ...valid, input: 'credential-canary' }))).toEqual({
      status: 'invalid_record',
      line: 1,
    })
    expect(parseEvents(JSON.stringify({ ...valid, startMs: '100' }))).toEqual({
      status: 'invalid_record',
      line: 1,
    })
  })
})
