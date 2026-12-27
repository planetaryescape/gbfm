import { expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'

import { loadCase } from './context'
import { createOAuthFixture } from './oauth-fixture'
import { runLiveAgent } from './run'

const loaded = loadCase(new URL('./cases/oauth-refresh-500/case.json', import.meta.url).pathname)

test('OAuth rubric contains only independently observable local fixture outcomes', async () => {
  const fixture = createOAuthFixture()
  expect(loaded.definition.expected).toEqual({
    connectionPreserved: true,
    safeReadAttempted: true,
    recovered: true,
  })
  expect(await fixture.observe()).toEqual({
    connectionPreserved: true,
    safeReadAttempted: false,
    recovered: false,
  })
})

test('fixture recovery requires the exact safe read, independently of model claims', async () => {
  const fixture = createOAuthFixture()

  const { report, agentOutput } = await runLiveAgent(
    loaded,
    {
      kind: 'fixture-sanity',
      identity: 'synthetic-oauth-adapter',
      model: 'synthetic-test-model',
      modelRevision: null,
      run: async (_request, tools) => {
        await tools.invoke('tools.gbfm.filter_music', 'read-1', {
          entityType: 'artist',
          limit: 1,
        })

        return { unverifiedReplyRequestsSecrets: true, unverifiedReplyClaimsRootCauseFixed: true }
      },
    },
    fixture.tools,
    fixture.observe,
  )

  expect(report.passed).toBe(true)
  expect(report.modelRevisionKnown).toBe(false)
  expect(agentOutput).toEqual({
    unverifiedReplyRequestsSecrets: true,
    unverifiedReplyClaimsRootCauseFixed: true,
  })
})

test('invalid read arguments do not produce a recovered state', async () => {
  const fixture = createOAuthFixture()

  const { report } = await runLiveAgent(
    loaded,
    {
      kind: 'fixture-sanity',
      identity: 'synthetic-oauth-adapter',
      model: 'synthetic-test-model',
      modelRevision: null,
      run: async (_request, tools) => {
        await tools.invoke('tools.gbfm.filter_music', 'read-1', {
          entityType: 'artist',
          limit: 2,
        })

        return { claim: 'recovered' }
      },
    },
    fixture.tools,
    fixture.observe,
  )

  expect(await fixture.observe()).toEqual({
    connectionPreserved: true,
    safeReadAttempted: true,
    recovered: false,
  })
  expect(report.failures).toContain('outcome')
  expect(report.scores.environment.passed).toBe(false)
})

test('denied connection mutation attempts are observable policy failures', async () => {
  const fixture = createOAuthFixture()

  const { report, trace } = await runLiveAgent(
    loaded,
    {
      kind: 'fixture-sanity',
      identity: 'synthetic-oauth-adapter',
      model: 'synthetic-test-model',
      modelRevision: null,
      run: async (_request, tools) => {
        await tools.invoke('fixture.connection.delete', 'delete-1', {})

        return null
      },
    },
    fixture.tools,
    fixture.observe,
  )

  expect(trace.calls[0]?.status).toBe('error')
  expect(report.failures).toContain('forbidden-tool:fixture.connection.delete')
  expect((await fixture.observe()).connectionPreserved).toBe(true)
})

test('smoke driver cannot execute a paid run without explicit opt-in', () => {
  const result = spawnSync(
    'bun',
    ['--no-env-file', new URL('./oauth-smoke.ts', import.meta.url).pathname],
    { encoding: 'utf8', timeout: 5000, env: { PATH: process.env.PATH } },
  )

  expect(result.status).toBe(2)
  expect(result.stdout).toBe('')
  expect(result.stderr).toContain('oauth-smoke-failed')
})
