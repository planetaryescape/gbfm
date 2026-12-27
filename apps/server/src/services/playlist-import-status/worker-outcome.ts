import { Cause, Exit, Match, Option, Predicate, Schema } from 'effect'

import { McpToolError } from '@/mcp/contracts'

export type WorkerQueueJobType = 'playlist_enrichment' | 'reminder'

export type WorkerQueueOutcome =
  | 'success'
  | 'pending'
  | 'refusal'
  | 'dependency_failure'
  | 'interruption'
  | 'defect'

export type WorkerQueueFailureOutcome = Exclude<WorkerQueueOutcome, 'success'>

export interface WorkerQueueOutcomeLog {
  readonly level: 'info' | 'warning' | 'error'
  readonly message: string
  readonly fields: {
    readonly jobType: WorkerQueueJobType
    readonly outcome: WorkerQueueFailureOutcome
  }
}

const classifyMcpCode = (code: McpToolError['code']): WorkerQueueFailureOutcome =>
  Match.value(code).pipe(
    Match.when('access_denied', () => 'refusal' as const),
    Match.when('invalid_input', () => 'refusal' as const),
    Match.when('not_found', () => 'refusal' as const),
    Match.when('conflict', () => 'refusal' as const),
    Match.when('expired', () => 'refusal' as const),
    Match.when('precondition_required', () => 'refusal' as const),
    Match.when('unavailable', () => 'dependency_failure' as const),
    Match.when('rate_limited', () => 'dependency_failure' as const),
    Match.when('verify_email', () => 'dependency_failure' as const),
    Match.when('notifications_disabled', () => 'dependency_failure' as const),
    Match.when('invalid_time', () => 'dependency_failure' as const),
    Match.exhaustive,
  )

const taggedFailureSchema = Schema.Struct({ _tag: Schema.String })

const classifyFailure = <E>(error: E): WorkerQueueFailureOutcome => {
  const tagged = Schema.decodeUnknownOption(taggedFailureSchema)(error)

  if (Option.isSome(tagged)) {
    if (Predicate.isTagged(tagged.value, 'PlaylistStatusWorkerPending')) return 'pending'

    if (Predicate.isTagged(tagged.value, 'PlaylistStatusWorkerNotEnabled')) return 'refusal'
  }

  const mcpError = Schema.decodeUnknownOption(McpToolError)(error)

  if (Option.isSome(mcpError)) return classifyMcpCode(mcpError.value.code)

  return 'dependency_failure'
}

export const classifyWorkerQueueExit = <A, E>(exit: Exit.Exit<A, E>): WorkerQueueOutcome => {
  if (Exit.isSuccess(exit)) return 'success'

  if (Cause.hasInterruptsOnly(exit.cause)) return 'interruption'

  if (Cause.hasDies(exit.cause)) return 'defect'

  const failure = Cause.findErrorOption(exit.cause)

  return Option.isSome(failure) ? classifyFailure(failure.value) : 'dependency_failure'
}

const outcomePresentations: Readonly<
  Record<
    WorkerQueueFailureOutcome,
    {
      readonly level: WorkerQueueOutcomeLog['level']
      readonly message: string
    }
  >
> = {
  pending: { level: 'info', message: '[worker.queue] Job pending; requesting retry' },
  refusal: { level: 'warning', message: '[worker.queue] Job refused; requesting retry' },
  dependency_failure: {
    level: 'error',
    message: '[worker.queue] Job dependency failure; requesting retry',
  },
  interruption: { level: 'warning', message: '[worker.queue] Job interrupted; requesting retry' },
  defect: { level: 'error', message: '[worker.queue] Job defect; requesting retry' },
}

export const workerQueueOutcomeLog = (
  jobType: WorkerQueueJobType,
  outcome: WorkerQueueFailureOutcome,
): WorkerQueueOutcomeLog => ({
  ...outcomePresentations[outcome],
  fields: { jobType, outcome },
})

export const settleWorkerQueueMessage = async (input: {
  readonly jobType: WorkerQueueJobType
  readonly exit: Exit.Exit<unknown, unknown>
  readonly ack: () => void
  readonly retry: () => void
  readonly log: (entry: WorkerQueueOutcomeLog) => Promise<void>
}): Promise<WorkerQueueOutcome> => {
  const outcome = classifyWorkerQueueExit(input.exit)

  if (outcome === 'success') {
    input.ack()

    return outcome
  }

  await input.log(workerQueueOutcomeLog(input.jobType, outcome))
  input.retry()

  return outcome
}
