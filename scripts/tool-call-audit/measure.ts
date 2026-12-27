import { Option, Schema } from 'effect'

/** Metadata only; identity must remain stable across replicas of the same invocation. */
export const AuditEvent = Schema.Struct({
  identity: Schema.NonEmptyString,
  harness: Schema.NonEmptyString,
  machine: Schema.NonEmptyString,
  session: Schema.NonEmptyString,
  tool: Schema.NonEmptyString,
  wrapper: Schema.Boolean,
  waitKind: Schema.optionalKey(Schema.Literals(['backend', 'human', 'delegated', 'unknown'])),
  outcome: Schema.Literals(['success', 'error', 'cancelled', 'unknown']),
  startMs: Schema.NullOr(Schema.Finite),
  endMs: Schema.NullOr(Schema.Finite),
  nativeDurationMs: Schema.NullOr(Schema.Finite),
})

type Event = typeof AuditEvent.Type

type Interval = { readonly start: number; readonly end: number }

const decodeEvent = Schema.decodeUnknownOption(Schema.fromJsonString(AuditEvent), {
  onExcessProperty: 'error',
})

/** Refuses malformed metadata without printing source lines or schema error payloads. */
export const parseEvents = (text: string) => {
  const events: Array<Event> = []
  const lines = text.split('\n')

  for (const [index, line] of lines.entries()) {
    if (line.trim().length === 0) continue
    const event = decodeEvent(line)

    if (Option.isNone(event)) {
      return { status: 'invalid_record' as const, line: index + 1 }
    }

    events.push(event.value)
  }

  return { status: 'parsed' as const, events }
}

const percentile = (values: ReadonlyArray<number>, percentile: number) => {
  if (values.length === 0) return null
  const ordered = values.toSorted((a, b) => a - b)

  return ordered[Math.ceil((ordered.length * percentile) / 100) - 1] ?? null
}

const unionMs = (intervals: ReadonlyArray<Interval>) => {
  let total = 0
  let end = Number.NEGATIVE_INFINITY

  for (const interval of intervals.toSorted((a, b) => a.start - b.start)) {
    total += Math.max(0, interval.end - Math.max(interval.start, end))
    end = Math.max(end, interval.end)
  }

  return total
}

const sameEvent = (left: Event, right: Event) =>
  left.harness === right.harness &&
  left.machine === right.machine &&
  left.session === right.session &&
  left.tool === right.tool &&
  left.wrapper === right.wrapper &&
  left.waitKind === right.waitKind &&
  left.outcome === right.outcome &&
  left.startMs === right.startMs &&
  left.endMs === right.endMs &&
  left.nativeDurationMs === right.nativeDurationMs

const summarize = (events: ReadonlyArray<Event>) => {
  const sessions = new Map<string, Array<Interval>>()
  const intervals: Array<number> = []
  const nativeDurations: Array<number> = []
  const outcomes = { success: 0, error: 0, cancelled: 0, unknown: 0 }
  let missingStart = 0
  let missingEnd = 0
  let invalidInterval = 0
  let invalidNativeDuration = 0

  for (const event of events) {
    outcomes[event.outcome] += 1

    if (event.nativeDurationMs !== null) {
      if (event.nativeDurationMs >= 0) nativeDurations.push(event.nativeDurationMs)
      else invalidNativeDuration += 1
    }

    if (event.startMs === null) missingStart += 1

    if (event.endMs === null) missingEnd += 1

    if (event.startMs === null || event.endMs === null) continue

    if (event.startMs < 0 || event.endMs < event.startMs) {
      invalidInterval += 1
      continue
    }

    intervals.push(event.endMs - event.startMs)
    const sessionKey = JSON.stringify([event.machine, event.harness, event.session])
    const sessionIntervals = sessions.get(sessionKey) ?? []

    sessionIntervals.push({ start: event.startMs, end: event.endMs })

    sessions.set(sessionKey, sessionIntervals)
  }

  return {
    calls: events.length,
    outcomes,
    measuredIntervals: intervals.length,
    missingStart,
    missingEnd,
    invalidInterval,
    intervalSumMs: intervals.reduce((sum, value) => sum + value, 0),
    sessionOccupancySumMs: [...sessions.values()].reduce(
      (sum, sessionIntervals) => sum + unionMs(sessionIntervals),
      0,
    ),
    intervalP50Ms: percentile(intervals, 50),
    intervalP95Ms: percentile(intervals, 95),
    nativeTimedCalls: nativeDurations.length,
    invalidNativeDuration,
    nativeDurationSumMs: nativeDurations.reduce((sum, value) => sum + value, 0),
    nativeP50Ms: percentile(nativeDurations, 50),
    nativeP95Ms: percentile(nativeDurations, 95),
  }
}

/** Rejects conflicting replicas; reports occupancy, never inferred user wait or active-work share. */
export const measureEvents = (events: ReadonlyArray<Event>) => {
  const unique = new Map<string, Event>()
  let duplicateRecords = 0

  for (const event of events) {
    const previous = unique.get(event.identity)

    if (previous !== undefined) {
      if (!sameEvent(previous, event)) {
        return { status: 'conflicting_identity' as const }
      }

      duplicateRecords += 1
      continue
    }

    unique.set(event.identity, event)
  }

  const operations = [...unique.values()].filter((event) => !event.wrapper)
  const groups = new Map<string, Array<Event>>()
  const waitKinds = ['backend', 'human', 'delegated', 'unknown'] as const

  for (const event of operations) {
    const key = JSON.stringify([
      event.machine,
      event.harness,
      event.tool,
      event.waitKind ?? 'unknown',
    ])

    const group = groups.get(key) ?? []
    group.push(event)
    groups.set(key, group)
  }

  const tools = [...groups.values()]
    .flatMap((group) => {
      const first = group[0]

      if (first === undefined) return []

      return [
        {
          machine: first.machine,
          harness: first.harness,
          tool: first.tool,
          waitKind: first.waitKind ?? 'unknown',
          ...summarize(group),
        },
      ]
    })
    .sort((a, b) => b.intervalSumMs - a.intervalSumMs)

  return {
    status: 'measured' as const,
    records: events.length,
    duplicateRecords,
    wrappersExcluded: unique.size - operations.length,
    ...summarize(operations),
    tools,
    occupancyByWaitKind: waitKinds.map((kind) => ({
      kind,
      ...summarize(operations.filter((event) => (event.waitKind ?? 'unknown') === kind)),
    })),
    limitations: [
      'sessionOccupancySumMs sums per-session interval unions, not fleet wall time or user wait.',
      'Native duration and timestamp-derived interval metrics have separate definitions.',
      'Missing timestamps are not inferred from duration, neighboring events or transcript timestamps.',
      'Proxy/native duplicates require collector reconciliation; stable identity only removes exact replicas.',
      'Wrapper exclusion is collector-supplied. Unknown nesting is not inferred.',
      'No active-work denominator, causal attribution or model-time estimate is inferred.',
      'Wait-kind classification is collector-supplied; omitted classification is unknown, not backend.',
      'Human-input and delegated/model waits are not backend latency or automatic optimization targets.',
    ],
  }
}
