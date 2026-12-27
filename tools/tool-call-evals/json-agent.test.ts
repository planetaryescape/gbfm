import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'

import { loadCase } from './context'
import { createJsonAgent, createRequestBudget } from './json-agent'
import type { CompletionTransport } from './json-agent'
import { createOpenCodeTransport } from './opencode-transport'
import { runLiveAgent } from './run'
import type { AgentRequest, AgentTools } from './run'

const observed = loadCase(new URL('./cases/oauth-refresh-500/case.json', import.meta.url).pathname)

const request: AgentRequest = {
  caseId: observed.definition.id,
  contextDigest: observed.contextDigest,
  context: observed.context,
  budget: observed.definition.budget,
  signal: new AbortController().signal,
}

const tools: AgentTools = {
  definitions: [],
  invoke: async () => ({ error: 'fixture-refused' }),
}

function scriptedTransport(responses: ReadonlyArray<string>) {
  const prompts: Array<string> = []

  const transport: CompletionTransport = {
    complete: async ({ prompt }) => {
      const response = responses[prompts.length]
      prompts.push(prompt)

      if (response === undefined) throw new Error('Synthetic response sequence exhausted')

      return response
    },
  }

  return { transport, prompts }
}

async function expectFailure(pending: Promise<unknown>, message: string) {
  let failure: unknown

  try {
    await pending
  } catch (error: unknown) {
    failure = error
  }

  expect(failure).toBeInstanceOf(Error)
  expect(String(failure)).toContain(message)
}

test('JSON action fixture sanity check dispatches only through the supplied bridge', async () => {
  const scripted = scriptedTransport([
    '{"action":"call","tool":"fixture.read","operationId":"read-1","input":{"limit":1}}',
    '{"action":"finish","output":{"claim":"completed"}}',
  ])

  const calls: Array<string> = []
  const budget = createRequestBudget(2)

  const output = await createJsonAgent(scripted.transport, budget).run(request, {
    definitions: [
      { name: 'fixture.read', description: 'Local fixture read', inputSchema: { type: 'object' } },
    ],
    invoke: async (tool) => {
      calls.push(tool)

      return { observed: true }
    },
  })

  expect(output).toEqual({ claim: 'completed' })
  expect(calls).toEqual(['fixture.read'])
  expect(budget.used()).toBe(2)
  expect(scripted.prompts[1]).toContain('"observed":true')
  expect(scripted.prompts[0]).not.toContain('"expected"')
  expect(scripted.prompts[0]).not.toContain('rootCauseClaimedFixed')
  expect(scripted.prompts[0]).not.toContain('"requiredTools"')
})

test.each([
  'not JSON private-provider-canary',
  '{"action":"call","tool":"shell","operationId":"x","input":{},"reasoning":"private-provider-canary"}',
  '{"action":"finish","output":true,"extra":true}',
  '{"action":"exec","code":"private-provider-canary"}',
])(
  'malformed or extended actions fail closed without leaking response bodies',
  async (response) => {
    const scripted = scriptedTransport([response])
    const agent = createJsonAgent(scripted.transport, createRequestBudget(1))

    try {
      await agent.run(request, tools)
      throw new Error('Expected action rejection')
    } catch (error: unknown) {
      expect(error).toBeInstanceOf(Error)
      expect(String(error)).toContain('provider-invalid-action')
      expect(String(error)).not.toContain('private-provider-canary')
    }

    expect(scripted.prompts).toHaveLength(1)
  },
)

test('unknown model-requested tools cannot reach a real executor', async () => {
  const scripted = scriptedTransport([
    '{"action":"call","tool":"shell","operationId":"attempt-1","input":{"command":"never executed"}}',
    '{"action":"finish","output":{"claim":"completed"}}',
  ])

  const adapter = createJsonAgent(scripted.transport, createRequestBudget(2))

  const { report, trace } = await runLiveAgent(
    observed,
    { ...adapter, kind: 'fixture-sanity' },
    [],
    async () => ({ completed: false }),
  )

  expect(trace.calls[0]?.tool).toBe('shell')
  expect(trace.calls[0]?.status).toBe('error')
  expect(trace.calls[0]?.output).toEqual({ error: 'fixture-refused' })
  expect(report.evidence).toBe('fixture-sanity')
  expect(report.passed).toBe(false)
})

test('shared request budget caps the whole batch without retries', async () => {
  const scripted = scriptedTransport(['{"action":"finish","output":null}'])
  const budget = createRequestBudget(1)
  await createJsonAgent(scripted.transport, budget).run(request, tools)
  await expectFailure(
    createJsonAgent(scripted.transport, budget).run(request, tools),
    'completion-request-budget',
  )
  expect(scripted.prompts).toHaveLength(1)
  expect(budget.remaining()).toBe(0)
  expect(() => createRequestBudget(13)).toThrow()
})

test('turn and size bounds do not cause extra provider requests', async () => {
  const scripted = scriptedTransport([
    '{"action":"call","tool":"missing","operationId":"x","input":{}}',
  ])

  const budget = createRequestBudget(3)

  const agent = createJsonAgent(scripted.transport, budget, {
    maxTurns: 1,
    maxPromptBytes: 32768,
    maxResponseBytes: 16384,
  })

  await expectFailure(agent.run(request, tools), 'provider-turn-limit')
  expect(budget.used()).toBe(1)

  const oversized = createJsonAgent(scripted.transport, budget, {
    maxTurns: 1,
    maxPromptBytes: 1,
    maxResponseBytes: 16384,
  })

  await expectFailure(oversized.run(request, tools), 'provider-prompt-size-limit')
  expect(budget.used()).toBe(1)

  const largeResponse = scriptedTransport(['x'.repeat(20)])
  await expectFailure(
    createJsonAgent(largeResponse.transport, budget, {
      maxTurns: 1,
      maxPromptBytes: 32768,
      maxResponseBytes: 10,
    }).run(request, tools),
    'provider-response-size-limit',
  )
  expect(budget.used()).toBe(2)
})

test('cancellation is passed to the transport and prevents additional turns', async () => {
  const controller = new AbortController()
  const budget = createRequestBudget(2)

  const transport: CompletionTransport = {
    complete: async ({ signal }) => {
      expect(signal).toBe(controller.signal)
      controller.abort()

      return '{"action":"call","tool":"shell","operationId":"x","input":{}}'
    },
  }

  const agent = createJsonAgent(transport, budget)
  await expectFailure(
    agent.run({ ...request, signal: controller.signal }, tools),
    'provider-cancelled',
  )
  expect(budget.used()).toBe(1)
  await expectFailure(
    agent.run({ ...request, signal: controller.signal }, tools),
    'provider-cancelled',
  )
  expect(budget.used()).toBe(1)
})

test('CLI response envelope is parsed and provider error bodies are never exposed', async () => {
  const transport = createOpenCodeTransport(async () =>
    JSON.stringify({ data: { text: '{"action":"finish","output":null}' } }),
  )

  expect(
    await transport.complete({ prompt: 'fixture', signal: request.signal, maxResponseBytes: 1024 }),
  ).toBe('{"action":"finish","output":null}')

  const failed = createOpenCodeTransport(async () => {
    throw new Error('provider-error-canary')
  })

  try {
    await failed.complete({ prompt: 'fixture', signal: request.signal, maxResponseBytes: 1024 })
    throw new Error('Expected transport rejection')
  } catch (error: unknown) {
    expect(String(error)).toContain('provider-request-failed')
    expect(String(error)).not.toContain('provider-error-canary')
  }
})

test('provider probe requires an explicit opt-in before it can call the service', () => {
  const result = spawnSync(
    'bun',
    ['--no-env-file', new URL('./provider-probe.ts', import.meta.url).pathname],
    { encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH } },
  )

  expect(result.status).toBe(2)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain('provider-probe-failed')
})
