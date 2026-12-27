import { performance } from 'node:perf_hooks'

import { Schema } from 'effect'

import { getIdFromSpotifyUrl } from '../../apps/server/src/services/url-utils'
import type { LoadedCase } from './context'
import { grade } from './grade'
import { parseTrace } from './schema'
import type { Trace } from './schema'

export function runSeam(loaded: LoadedCase) {
  if (loaded.definition.lane !== 'seam') throw new Error('A seam case is required')
  const start = performance.now()
  const outcome = getIdFromSpotifyUrl(loaded.definition.input)
  const durationMs = performance.now() - start

  return grade(
    loaded,
    parseTrace({
      version: 1,
      caseId: loaded.definition.id,
      contextDigest: loaded.contextDigest,
      evidence: 'production-seam',
      producer: 'production:services/url-utils#getIdFromSpotifyUrl',
      model: null,
      modelRevision: null,
      wallMs: durationMs,
      outcome,
      calls: [
        {
          tool: loaded.definition.seam,
          operationId: 'seam',
          attempt: 1,
          startMs: 0,
          durationMs,
          status: 'success',
          input: loaded.definition.input,
          output: outcome,
        },
      ],
    }),
  )
}

export interface AgentRequest {
  readonly caseId: string
  readonly contextDigest: string
  readonly context: LoadedCase['context']
  readonly budget: LoadedCase['definition']['budget']
  readonly signal: AbortSignal
}

export interface FixtureTool {
  readonly name: string
  readonly description: string
  readonly inputSchema: Schema.Json
  readonly invoke: (input: Schema.Json, signal: AbortSignal) => Promise<Schema.Json>
}

export interface AgentTools {
  readonly definitions: ReadonlyArray<{
    readonly name: string
    readonly description: string
    readonly inputSchema: Schema.Json
  }>
  readonly invoke: (tool: string, operationId: string, input: Schema.Json) => Promise<Schema.Json>
}

export interface LiveAgentAdapter {
  readonly kind: 'model' | 'fixture-sanity'
  readonly identity: string
  readonly model: string
  readonly modelRevision: string | null
  readonly run: (request: AgentRequest, tools: AgentTools) => Promise<Schema.Json>
}

export async function runLiveAgent(
  loaded: LoadedCase,
  adapter: LiveAgentAdapter,
  fixtures: ReadonlyArray<FixtureTool>,
  observe: () => Promise<Schema.Json>,
) {
  if (loaded.definition.lane !== 'agent') throw new Error('An agent case is required')
  const registry = new Map(fixtures.map((fixture) => [fixture.name, fixture]))

  if (registry.size !== fixtures.length) throw new Error('Duplicate fixture tool name')
  const start = performance.now()
  const calls: Array<Trace['calls'][number]> = []
  const attempts = new Map<string, number>()
  const parseJson = Schema.decodeUnknownSync(Schema.Json)
  const controller = new AbortController()
  const pending: Array<Promise<Schema.Json>> = []
  let retries = 0
  let open = true
  let agentOutput: Schema.Json = null
  let invalidCall = false

  const timeout = setTimeout(
    () => {
      open = false
      controller.abort()
    },
    Math.min(2_147_483_647, Math.ceil(loaded.definition.budget.wallMs)),
  )

  const invokeFixture: AgentTools['invoke'] = async (tool, operationId, input) => {
    const startMs = performance.now() - start
    const attempt = (attempts.get(operationId) ?? 0) + 1
    const parsedInput = parseJson(input)
    const fixture = registry.get(tool)

    const overBudget =
      calls.length >= loaded.definition.budget.calls ||
      (attempt > 1 && retries >= loaded.definition.budget.retries) ||
      startMs > loaded.definition.budget.wallMs ||
      calls.reduce((total, call) => total + call.durationMs, 0) > loaded.definition.budget.toolMs

    const call: Trace['calls'][number] = {
      tool,
      operationId,
      attempt,
      startMs,
      durationMs: 0,
      status: 'error',
      input: parsedInput,
      output: { error: 'fixture-refused' },
    }

    attempts.set(operationId, attempt)

    if (attempt > 1) retries += 1

    if (!fixture || overBudget) {
      calls.push(call)

      return call.output
    }

    const position = calls.length
    calls.push(call)

    try {
      const output = parseJson(await fixture.invoke(parsedInput, controller.signal))
      calls[position] = {
        ...call,
        status: 'success',
        output,
        durationMs: performance.now() - start - startMs,
      }

      return output
    } catch {
      calls[position] = {
        ...call,
        durationMs: performance.now() - start - startMs,
      }

      return call.output
    }
  }

  try {
    agentOutput = parseJson(
      await adapter.run(
        {
          caseId: loaded.definition.id,
          contextDigest: loaded.contextDigest,
          context: loaded.context,
          budget: loaded.definition.budget,
          signal: controller.signal,
        },
        {
          definitions: fixtures.map(({ name, description, inputSchema }) => ({
            name,
            description,
            inputSchema,
          })),
          invoke: (tool, operationId, input) => {
            if (!open || controller.signal.aborted) {
              return Promise.resolve({ error: 'fixture-closed' })
            }

            const result = invokeFixture(tool, operationId, input)
            pending.push(result)

            return result
          },
        },
      ),
    )
  } finally {
    open = false
    controller.abort()
    clearTimeout(timeout)
    const settled = await Promise.allSettled(pending)
    invalidCall = settled.some((result) => result.status === 'rejected')
  }

  if (invalidCall) throw new Error('Invalid fixture call')

  const outcome = parseJson(await observe())

  const trace = parseTrace({
    version: 1,
    caseId: loaded.definition.id,
    contextDigest: loaded.contextDigest,
    evidence: adapter.kind === 'model' ? 'live-agent' : 'fixture-sanity',
    producer: adapter.identity,
    model: adapter.model,
    modelRevision: adapter.modelRevision,
    wallMs: performance.now() - start,
    outcome,
    calls,
  })

  return { report: grade(loaded, trace), trace, agentOutput }
}
