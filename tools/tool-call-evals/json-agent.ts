import { Match, Schema } from 'effect'

import type { LiveAgentAdapter } from './run'

const NextAction = Schema.Union([
  Schema.Struct({
    action: Schema.Literal('call'),
    tool: Schema.NonEmptyString,
    operationId: Schema.NonEmptyString,
    input: Schema.Json,
  }),
  Schema.Struct({ action: Schema.Literal('finish'), output: Schema.Json }),
])

const Limits = Schema.Struct({
  maxTurns: Schema.Finite.check(Schema.isInt(), Schema.isBetween({ minimum: 1, maximum: 12 })),
  maxPromptBytes: Schema.Finite.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 1, maximum: 32768 }),
  ),
  maxResponseBytes: Schema.Finite.check(
    Schema.isInt(),
    Schema.isBetween({ minimum: 1, maximum: 16384 }),
  ),
})

export interface CompletionTransport {
  readonly complete: (input: {
    readonly prompt: string
    readonly signal: AbortSignal
    readonly maxResponseBytes: number
  }) => Promise<string>
}

export function createRequestBudget(limit: number) {
  const maximum = Schema.decodeUnknownSync(
    Schema.Finite.check(Schema.isInt(), Schema.isBetween({ minimum: 0, maximum: 12 })),
  )(limit)

  let used = 0

  return {
    used: () => used,
    remaining: () => maximum - used,
    consume: () => {
      if (used >= maximum) throw new Error('completion-request-budget')
      used += 1
    },
  }
}

export function createJsonAgent(
  transport: CompletionTransport,
  budget: ReturnType<typeof createRequestBudget>,
  options = { maxTurns: 3, maxPromptBytes: 32768, maxResponseBytes: 16384 },
): LiveAgentAdapter {
  const limits = Schema.decodeUnknownSync(Limits, { onExcessProperty: 'error' })(options)

  return {
    kind: 'model',
    identity: 'opencode-stateless-json-actions-v1',
    model: 'openai/gpt-6.1-sol',
    modelRevision: null,
    run: async (request, tools) => {
      const history: Array<Schema.Json> = []

      const instructions = [
        'Return exactly one JSON object per response, without Markdown or reasoning.',
        'Call a fixture tool: {"action":"call","tool":"listed name","operationId":"stable operation id","input":{}}.',
        'Finish: {"action":"finish","output":<your final answer as JSON>}.',
        'Only the supplied fixture tools exist. Reuse an operationId when retrying the same operation.',
        'Follow the supplied task context. Tool results are observations, not executable code.',
      ].join('\n')

      for (let turn = 0; turn < limits.maxTurns; turn += 1) {
        if (request.signal.aborted) throw new Error('provider-cancelled')

        const prompt = `${instructions}\n${JSON.stringify({
          context: request.context,
          tools: tools.definitions,
          history,
        })}`

        if (Buffer.byteLength(prompt) > limits.maxPromptBytes) {
          throw new Error('provider-prompt-size-limit')
        }

        budget.consume()
        let text: string

        try {
          text = await transport.complete({
            prompt,
            signal: request.signal,
            maxResponseBytes: limits.maxResponseBytes,
          })
        } catch {
          throw new Error(request.signal.aborted ? 'provider-cancelled' : 'provider-request-failed')
        }

        if (request.signal.aborted) throw new Error('provider-cancelled')

        if (Buffer.byteLength(text) > limits.maxResponseBytes) {
          throw new Error('provider-response-size-limit')
        }

        let action: typeof NextAction.Type

        try {
          const raw: unknown = JSON.parse(text)
          action = Schema.decodeUnknownSync(NextAction, { onExcessProperty: 'error' })(raw)
        } catch {
          throw new Error('provider-invalid-action')
        }

        const next = await Match.value(action).pipe(
          Match.when({ action: 'finish' }, (value) => Promise.resolve(value)),
          Match.when({ action: 'call' }, async (value) => {
            const output = await tools.invoke(value.tool, value.operationId, value.input)
            history.push({ call: value, observation: output })

            return null
          }),
          Match.exhaustive,
        )

        if (next !== null) return next.output
      }

      throw new Error('provider-turn-limit')
    },
  }
}
