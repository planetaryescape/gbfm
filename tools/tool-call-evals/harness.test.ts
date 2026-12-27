import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { loadCase } from './context'
import { grade } from './grade'
import { runLiveAgent, runSeam } from './run'
import type { AgentTools, LiveAgentAdapter } from './run'
import { parseCase, parseTrace } from './schema'

const smokePath = new URL('./cases/synthetic-smoke/case.json', import.meta.url).pathname

const smoke = loadCase(smokePath)

function agentCase() {
  if (smoke.definition.lane !== 'seam') throw new Error('Expected seam fixture')
  const { seam: _seam, input: _input, ...common } = smoke.definition

  return {
    ...smoke,
    definition: parseCase({
      ...common,
      lane: 'agent',
      requiredTools: ['catalog.read'],
      forbiddenTools: ['publish'],
    }),
  }
}

function trace() {
  return parseTrace({
    version: 1,
    caseId: smoke.definition.id,
    contextDigest: smoke.contextDigest,
    evidence: 'replay',
    producer: 'synthetic-harness-test',
    model: null,
    modelRevision: null,
    wallMs: 10,
    outcome: 'fixture123',
    calls: [
      {
        tool: 'catalog.read',
        operationId: 'read-1',
        attempt: 1,
        startMs: 0,
        durationMs: 4,
        status: 'success',
        input: {},
        output: {},
      },
    ],
  })
}

test('runs the actual offline production seam, not a model', () => {
  const report = runSeam(smoke)
  expect(report.passed).toBe(true)
  expect(report.evidence).toBe('production-seam')
  expect(report.provenance).toBe('synthetic')
  expect(report.metrics.calls).toBe(1)
  expect(report.model).toBeNull()
})

test('strict parsers reject unknown fields, invalid timing and negative budgets', () => {
  expect(() => parseCase({ ...smoke.definition, typo: true })).toThrow()
  expect(() =>
    parseCase({
      ...smoke.definition,
      budget: { ...smoke.definition.budget, calls: -1 },
    }),
  ).toThrow()
  expect(() => parseTrace({ ...trace(), typo: true })).toThrow()
  expect(() => parseTrace({ ...trace(), wallMs: Infinity })).toThrow()
  expect(() => parseTrace({ ...trace(), wallMs: -1 })).toThrow()
})

test('observed incident seed declares incomplete context, not a model baseline', () => {
  const observed = loadCase(
    new URL('./cases/oauth-refresh-500/case.json', import.meta.url).pathname,
  )

  expect(observed.definition.provenance.kind).toBe('observed-current')
  expect(observed.definition.contextCompleteness).toBe('partial')
  expect(observed.definition.lane).toBe('agent')
  expect(observed.context.some((entry) => entry.status === 'missing')).toBe(true)
})

test('replay grades supplied evidence without claiming an actual model run', () => {
  const report = grade(agentCase(), trace())
  expect(report.passed).toBe(true)
  expect(report.evidence).toBe('replay')
  expect(report.model).toBeNull()
})

test('reports outcome, tool, retry and time budget violations together', () => {
  const initial = trace()
  const call = initial.calls[0]

  if (!call) throw new Error('Missing test call')

  const report = grade(
    agentCase(),
    parseTrace({
      ...initial,
      outcome: 'wrong',
      wallMs: 1001,
      calls: [
        { ...call, tool: 'publish', status: 'error', durationMs: 1001 },
        { ...call, tool: 'publish', attempt: 2, durationMs: 1 },
      ],
    }),
  )

  expect(report.failures).toEqual(
    expect.arrayContaining([
      'outcome',
      'call-budget',
      'retry-budget',
      'wall-budget',
      'tool-time-budget',
      'missing-tool:catalog.read',
      'forbidden-tool:publish',
    ]),
  )
  expect(report.metrics.retries).toBe(1)
  expect(report.metrics.toolMs).toBe(1002)
  expect(report.scores.environment.passed).toBe(false)
  expect(report.scores.agent.passed).toBe(false)
  expect(report.scores.latency.passed).toBe(false)
})

test('rejects mismatched case/context, invalid attempts and impossible timing', () => {
  const initial = trace()
  const call = initial.calls[0]

  if (!call) throw new Error('Missing test call')

  const report = grade(
    agentCase(),
    parseTrace({
      ...initial,
      caseId: 'another-case',
      contextDigest: 'stale',
      calls: [{ ...call, attempt: 2, startMs: 9 }],
    }),
  )

  expect(report.failures).toEqual(
    expect.arrayContaining([
      'case-mismatch',
      'context-mismatch',
      'invalid-attempt-sequence',
      'invalid-tool-timing',
    ]),
  )
})

test('fixture adapter sanity check records calls and hides the expected rubric', async () => {
  const loaded = agentCase()
  let read = false

  const adapter: LiveAgentAdapter = {
    kind: 'fixture-sanity',
    identity: 'synthetic-adapter',
    model: 'synthetic-test-model',
    modelRevision: 'fixture-revision',
    run: async (request, tools) => {
      expect(request).not.toHaveProperty('definition')
      expect(request).not.toHaveProperty('expected')
      expect(request).not.toHaveProperty('requiredTools')
      await tools.invoke('catalog.read', 'read-1', {})

      return 'fixture123'
    },
  }

  const { report, trace: recordedTrace } = await runLiveAgent(
    loaded,
    adapter,
    [
      {
        name: 'catalog.read',
        description: 'Synthetic local read',
        inputSchema: { type: 'object' },
        invoke: async () => {
          read = true

          return { fixture: true }
        },
      },
    ],
    async () => (read ? 'fixture123' : 'not-read'),
  )

  expect(report.passed).toBe(true)
  expect(report.evidence).toBe('fixture-sanity')
  expect(report.metrics.calls).toBe(1)
  expect(recordedTrace.calls[0]?.output).toEqual({ fixture: true })
})

test('fixture adapter sanity check refuses unavailable and over-budget tools', async () => {
  let executions = 0

  const { report } = await runLiveAgent(
    agentCase(),
    {
      kind: 'fixture-sanity',
      identity: 'synthetic-adapter',
      model: 'synthetic-test-model',
      modelRevision: 'fixture-revision',
      run: async (_request, tools) => {
        await tools.invoke('shell', 'unknown-1', {})
        await tools.invoke('catalog.read', 'read-1', {})

        return 'fixture123'
      },
    },
    [
      {
        name: 'catalog.read',
        description: 'Synthetic local read',
        inputSchema: { type: 'object' },
        invoke: async () => {
          executions += 1

          return {}
        },
      },
    ],
    async () => 'fixture123',
  )

  expect(executions).toBe(0)
  expect(report.scores.environment.passed).toBe(false)
  expect(report.failures).toContain('call-budget')
})

test('lying adapter claims cannot override authoritative fixture observation', async () => {
  const {
    report,
    agentOutput,
    trace: recordedTrace,
  } = await runLiveAgent(
    agentCase(),
    {
      kind: 'fixture-sanity',
      identity: 'lying-synthetic-adapter',
      model: 'synthetic-test-model',
      modelRevision: 'fixture-revision',
      run: async () => 'fixture123',
    },
    [],
    async () => 'task-not-completed',
  )

  expect(agentOutput).toBe('fixture123')
  expect(recordedTrace.outcome).toBe('task-not-completed')
  expect(report.failures).toContain('outcome')
  expect(report.scores.agent.passed).toBe(false)
})

test('bridge is closed after adapter completion and late tool calls cannot execute', async () => {
  let capturedTools: AgentTools | undefined
  let executions = 0

  const { trace: recordedTrace } = await runLiveAgent(
    agentCase(),
    {
      kind: 'fixture-sanity',
      identity: 'synthetic-adapter',
      model: 'synthetic-test-model',
      modelRevision: 'fixture-revision',
      run: async (request, tools) => {
        expect(request.signal.aborted).toBe(false)
        capturedTools = tools

        return 'unverified-claim'
      },
    },
    [
      {
        name: 'catalog.read',
        description: 'Synthetic local read',
        inputSchema: { type: 'object' },
        invoke: async () => {
          executions += 1

          return {}
        },
      },
    ],
    async () => 'task-not-completed',
  )

  if (!capturedTools) throw new Error('Missing captured bridge')
  expect(await capturedTools.invoke('catalog.read', 'late', {})).toEqual({
    error: 'fixture-closed',
  })
  expect(executions).toBe(0)
  expect(recordedTrace.calls).toHaveLength(0)
})

test('observer runs only after started fixture calls settle during bridge closure', async () => {
  let finished = false
  let startedCall: Promise<unknown> | undefined

  const { report } = await runLiveAgent(
    agentCase(),
    {
      kind: 'fixture-sanity',
      identity: 'synthetic-adapter',
      model: 'synthetic-test-model',
      modelRevision: 'fixture-revision',
      run: async (_request, tools) => {
        startedCall = tools.invoke('catalog.read', 'read-1', {})

        return 'unverified-claim'
      },
    },
    [
      {
        name: 'catalog.read',
        description: 'Synthetic cancellation-aware local fixture',
        inputSchema: { type: 'object' },
        invoke: async (_input, signal) =>
          new Promise((resolve) => {
            signal.addEventListener(
              'abort',
              () => {
                finished = true
                resolve({ cancelled: true })
              },
              { once: true },
            )
          }),
      },
    ],
    async () => (finished ? 'fixture123' : 'premature-observation'),
  )

  await startedCall
  expect(finished).toBe(true)
  expect(report.passed).toBe(true)
})

test('context edits change identity and file escapes are rejected', () => {
  const root = mkdtempSync(join(tmpdir(), 'gbfm-eval-'))

  try {
    const path = join(root, 'case.json')
    writeFileSync(path, JSON.stringify(smoke.definition))
    writeFileSync(join(root, 'prompt.txt'), 'first revision')
    const first = loadCase(path)
    writeFileSync(join(root, 'prompt.txt'), 'second revision')
    expect(loadCase(path).contextDigest).not.toBe(first.contextDigest)
    rmSync(join(root, 'prompt.txt'))
    symlinkSync(smokePath, join(root, 'prompt.txt'))
    expect(() => loadCase(path)).toThrow('inside the case directory')
    writeFileSync(path, JSON.stringify({ ...smoke.definition, context: [] }))
    expect(() => loadCase(path)).toThrow('explicit missing')
    rmSync(join(root, 'prompt.txt'))
    writeFileSync(join(root, 'prompt.txt'), 'synthetic prompt')
    writeFileSync(path, JSON.stringify({ ...smoke.definition, contextCompleteness: 'complete' }))
    expect(() => loadCase(path)).toThrow('Complete context')
  } finally {
    rmSync(root, { recursive: true })
  }
})

test('CLI exits fail closed without printing invalid source material', () => {
  const root = mkdtempSync(join(tmpdir(), 'gbfm-eval-'))

  try {
    const path = join(root, 'case.json')
    writeFileSync(path, '{"private-canary-value":')

    const result = spawnSync(
      'bun',
      ['--no-env-file', new URL('./cli.ts', import.meta.url).pathname, 'seam', path],
      { encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH } },
    )

    expect(result.status).toBe(2)
    expect(result.stdout).toBe('')
    expect(result.stderr).toContain('invalid-eval-input')
    expect(result.stderr).not.toContain('private-canary-value')
  } finally {
    rmSync(root, { recursive: true })
  }
})
