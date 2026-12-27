import { isDeepStrictEqual } from 'node:util'

import type { LoadedCase } from './context'
import type { Trace } from './schema'

export function grade(loaded: LoadedCase, trace: Trace) {
  const { definition, contextDigest } = loaded
  const failures: Array<string> = []

  if (definition.id !== trace.caseId) failures.push('case-mismatch')

  if (contextDigest !== trace.contextDigest) failures.push('context-mismatch')

  if (
    (definition.lane === 'seam' && trace.evidence !== 'production-seam') ||
    (definition.lane === 'agent' && trace.evidence === 'production-seam')
  ) {
    failures.push('evidence-lane-mismatch')
  }

  if (trace.evidence === 'live-agent' && !trace.model) {
    failures.push('missing-model-identity')
  }

  if (!isDeepStrictEqual(definition.expected, trace.outcome)) failures.push('outcome')
  const attempts = new Map<string, number>()
  const tools = new Map<string, string>()
  let retries = 0
  let toolMs = 0

  for (const call of trace.calls) {
    const prior = attempts.get(call.operationId) ?? 0

    if (call.status === 'error') failures.push('tool-error')

    if (call.attempt !== prior + 1) failures.push('invalid-attempt-sequence')
    const previousTool = tools.get(call.operationId)

    if (previousTool !== undefined && previousTool !== call.tool) {
      failures.push('operation-tool-mismatch')
    }

    if (prior > 0) retries += 1
    attempts.set(call.operationId, call.attempt)
    tools.set(call.operationId, call.tool)
    toolMs += call.durationMs

    if (call.startMs + call.durationMs > trace.wallMs) failures.push('invalid-tool-timing')
  }

  if (trace.calls.length > definition.budget.calls) failures.push('call-budget')

  if (retries > definition.budget.retries) failures.push('retry-budget')

  if (trace.wallMs > definition.budget.wallMs) failures.push('wall-budget')

  if (toolMs > definition.budget.toolMs) failures.push('tool-time-budget')

  if (definition.lane === 'agent') {
    const used = new Set(trace.calls.map((call) => call.tool))

    for (const tool of definition.requiredTools) {
      if (!used.has(tool)) failures.push(`missing-tool:${tool}`)
    }

    for (const tool of definition.forbiddenTools) {
      if (used.has(tool)) failures.push(`forbidden-tool:${tool}`)
    }
  }

  const latencyFailures = failures.filter(
    (failure) => failure === 'wall-budget' || failure === 'tool-time-budget',
  )

  const agentFailures = failures.filter(
    (failure) =>
      definition.lane === 'agent' &&
      (failure === 'outcome' ||
        failure === 'call-budget' ||
        failure === 'retry-budget' ||
        failure.startsWith('missing-tool:') ||
        failure.startsWith('forbidden-tool:')),
  )

  const environmentFailures = failures.filter(
    (failure) =>
      !latencyFailures.some((latencyFailure) => latencyFailure === failure) &&
      !agentFailures.includes(failure),
  )

  return {
    caseId: definition.id,
    lane: definition.lane,
    provenance: definition.provenance.kind,
    contextCompleteness: definition.contextCompleteness,
    split: definition.split,
    evidence: trace.evidence,
    contextDigest,
    producer: trace.producer,
    model: trace.model,
    modelRevision: trace.modelRevision,
    modelRevisionKnown: trace.modelRevision !== null,
    passed: failures.length === 0,
    failures: [...new Set(failures)],
    scores: {
      environment: { passed: environmentFailures.length === 0, failures: environmentFailures },
      agent: {
        applicable: definition.lane === 'agent',
        passed: agentFailures.length === 0,
        failures: agentFailures,
      },
      latency: { passed: latencyFailures.length === 0, failures: latencyFailures },
    },
    metrics: { calls: trace.calls.length, retries, wallMs: trace.wallMs, toolMs },
    missingContext: loaded.context
      .filter((entry) => entry.status === 'missing')
      .map((entry) => ({ kind: entry.kind, identity: entry.identity })),
  }
}
