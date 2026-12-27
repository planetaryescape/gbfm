import { Schema } from 'effect'

const Count = Schema.Finite.check(Schema.isInt(), Schema.isGreaterThanOrEqualTo(0))

const Milliseconds = Schema.Finite.check(Schema.isGreaterThanOrEqualTo(0))

const Identity = {
  kind: Schema.Literals(['prompt', 'skill', 'AGENTS', 'CLAUDE', 'tools']),
  identity: Schema.NonEmptyString,
  revision: Schema.NullOr(Schema.NonEmptyString),
}

const ContextEntry = Schema.Union([
  Schema.Struct({ ...Identity, status: Schema.Literal('available'), file: Schema.NonEmptyString }),
  Schema.Struct({ ...Identity, status: Schema.Literal('missing'), reason: Schema.NonEmptyString }),
])

const Common = {
  version: Schema.Literal(1),
  id: Schema.NonEmptyString,
  provenance: Schema.Struct({
    kind: Schema.Literals(['observed-current', 'historical', 'synthetic']),
    source: Schema.NonEmptyString,
    revision: Schema.NullOr(Schema.NonEmptyString),
  }),
  context: Schema.Array(ContextEntry),
  contextCompleteness: Schema.Literals(['complete', 'partial']),
  split: Schema.Literals(['development', 'held-out']),
  budget: Schema.Struct({
    calls: Count,
    retries: Count,
    wallMs: Milliseconds,
    toolMs: Milliseconds,
  }),
}

export const EvalCase = Schema.Union([
  Schema.Struct({
    ...Common,
    lane: Schema.Literal('seam'),
    seam: Schema.Literal('spotify-id'),
    input: Schema.String,
    expected: Schema.NullOr(Schema.String),
  }),
  Schema.Struct({
    ...Common,
    lane: Schema.Literal('agent'),
    expected: Schema.Json,
    requiredTools: Schema.Array(Schema.NonEmptyString),
    forbiddenTools: Schema.Array(Schema.NonEmptyString),
  }),
])

export type EvalCase = typeof EvalCase.Type

export const Trace = Schema.Struct({
  version: Schema.Literal(1),
  caseId: Schema.NonEmptyString,
  contextDigest: Schema.NonEmptyString,
  evidence: Schema.Literals(['production-seam', 'replay', 'fixture-sanity', 'live-agent']),
  producer: Schema.NonEmptyString,
  model: Schema.NullOr(Schema.NonEmptyString),
  modelRevision: Schema.NullOr(Schema.NonEmptyString),
  wallMs: Milliseconds,
  outcome: Schema.Json,
  calls: Schema.Array(
    Schema.Struct({
      tool: Schema.NonEmptyString,
      operationId: Schema.NonEmptyString,
      attempt: Count.check(Schema.isGreaterThanOrEqualTo(1)),
      startMs: Milliseconds,
      durationMs: Milliseconds,
      status: Schema.Literals(['success', 'error']),
      input: Schema.Json,
      output: Schema.Json,
    }),
  ),
})

export type Trace = typeof Trace.Type

export const parseCase = Schema.decodeUnknownSync(EvalCase, { onExcessProperty: 'error' })

export const parseTrace = Schema.decodeUnknownSync(Trace, { onExcessProperty: 'error' })
