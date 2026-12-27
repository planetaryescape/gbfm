import { Effect, type Exit } from 'effect'
import { expect, test } from 'vitest'

import { McpToolError } from '@/mcp/contracts'

import { PlaylistStatusWorkerNotEnabled } from './outbox'
import { PlaylistStatusWorkerPending } from './worker-entrypoint'
import {
  settleWorkerQueueMessage,
  type WorkerQueueJobType,
  type WorkerQueueOutcomeLog,
} from './worker-outcome'

const erase = <A, E>(effect: Effect.Effect<A, E>): Promise<Exit.Exit<unknown, unknown>> =>
  Effect.runPromiseExit(effect)

const settle = async (
  exit: Exit.Exit<unknown, unknown>,
  jobType: WorkerQueueJobType = 'playlist_enrichment',
) => {
  const acks: Array<string> = []
  const retries: Array<string> = []
  const logs: Array<WorkerQueueOutcomeLog> = []

  const outcome = await settleWorkerQueueMessage({
    jobType,
    exit,
    ack: () => acks.push('ack'),
    retry: () => retries.push('retry'),
    log: async (entry) => {
      logs.push(entry)
    },
  })

  return { outcome, acks, retries, logs }
}

test('worker queue outcome settlement preserves ack/retry while classifying bounded failures', async () => {
  const success = await settle(await erase(Effect.succeed(undefined)))
  expect(success).toEqual({ outcome: 'success', acks: ['ack'], retries: [], logs: [] })

  const pending = await settle(await erase(Effect.fail(new PlaylistStatusWorkerPending())))
  expect(pending).toEqual({
    outcome: 'pending',
    acks: [],
    retries: ['retry'],
    logs: [
      {
        level: 'info',
        message: '[worker.queue] Job pending; requesting retry',
        fields: { jobType: 'playlist_enrichment', outcome: 'pending' },
      },
    ],
  })

  const refusal = await settle(
    await erase(Effect.fail(new PlaylistStatusWorkerNotEnabled())),
    'reminder',
  )

  expect(refusal).toEqual({
    outcome: 'refusal',
    acks: [],
    retries: ['retry'],
    logs: [
      {
        level: 'warning',
        message: '[worker.queue] Job refused; requesting retry',
        fields: { jobType: 'reminder', outcome: 'refusal' },
      },
    ],
  })

  const accessDenied = await settle(
    await erase(
      Effect.fail(
        new McpToolError({
          code: 'access_denied',
          message: 'private access detail',
        }),
      ),
    ),
  )

  expect(accessDenied.outcome).toBe('refusal')
  expect(accessDenied.retries).toEqual(['retry'])
  expect(JSON.stringify(accessDenied.logs)).not.toContain('private access detail')

  const dependency = await settle(
    await erase(
      Effect.fail(
        new McpToolError({
          code: 'unavailable',
          message: 'private dependency detail',
        }),
      ),
    ),
  )

  expect(dependency).toEqual({
    outcome: 'dependency_failure',
    acks: [],
    retries: ['retry'],
    logs: [
      {
        level: 'error',
        message: '[worker.queue] Job dependency failure; requesting retry',
        fields: { jobType: 'playlist_enrichment', outcome: 'dependency_failure' },
      },
    ],
  })
  expect(JSON.stringify(dependency.logs)).not.toContain('private dependency detail')

  const interruption = await settle(await erase(Effect.interrupt))
  expect(interruption).toEqual({
    outcome: 'interruption',
    acks: [],
    retries: ['retry'],
    logs: [
      {
        level: 'warning',
        message: '[worker.queue] Job interrupted; requesting retry',
        fields: { jobType: 'playlist_enrichment', outcome: 'interruption' },
      },
    ],
  })

  const defect = await settle(await erase(Effect.die(new Error('private defect detail'))))
  expect(defect).toEqual({
    outcome: 'defect',
    acks: [],
    retries: ['retry'],
    logs: [
      {
        level: 'error',
        message: '[worker.queue] Job defect; requesting retry',
        fields: { jobType: 'playlist_enrichment', outcome: 'defect' },
      },
    ],
  })
  expect(JSON.stringify(defect.logs)).not.toContain('private defect detail')
})
