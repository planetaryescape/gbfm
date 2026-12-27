import { Match } from 'effect'

export type PlaylistStatusImplementation =
  | 'import_orchestrator'
  | 'sync_orchestrator'
  | 'enrichment_orchestrator'
  | 'unsupported'

export type PlaylistStatusPhase =
  | 'importing'
  | 'enrichment_pending'
  | 'enriching'
  | 'completed'
  | 'partial'
  | 'failed'
  | 'interrupted'
  | 'retired'

export type PlaylistStatusDeliveryDecision =
  | 'import_orchestrator'
  | 'sync_orchestrator'
  | 'enrichment_orchestrator'
  | 'terminal_ack'
  | 'unsupported'

const phaseBucket = (phase: PlaylistStatusPhase) =>
  Match.value(phase).pipe(
    Match.when('importing', () => 'importing' as const),
    Match.when('enrichment_pending', () => 'enrichment' as const),
    Match.when('enriching', () => 'enrichment' as const),
    Match.when('completed', () => 'terminal' as const),
    Match.when('partial', () => 'terminal' as const),
    Match.when('failed', () => 'terminal' as const),
    Match.when('interrupted', () => 'terminal' as const),
    Match.when('retired', () => 'terminal' as const),
    Match.exhaustive,
  )

const modeImplementation = (mode: 'import' | 'sync') =>
  Match.value(mode).pipe(
    Match.when('import', () => 'import_orchestrator' as const),
    Match.when('sync', () => 'sync_orchestrator' as const),
    Match.exhaustive,
  )

export const selectPlaylistStatusImplementation = (input: {
  readonly mode: 'import' | 'sync'
  readonly phase: PlaylistStatusPhase
}): PlaylistStatusImplementation =>
  Match.value(phaseBucket(input.phase)).pipe(
    Match.when('enrichment', () => 'enrichment_orchestrator' as const),
    Match.when('importing', () => modeImplementation(input.mode)),
    Match.when('terminal', () => 'unsupported' as const),
    Match.exhaustive,
  )

export const selectPlaylistStatusDelivery = (input: {
  readonly mode: 'import' | 'sync'
  readonly phase: PlaylistStatusPhase
  readonly dispatchAttempts: number | null
}): PlaylistStatusDeliveryDecision =>
  Match.value(phaseBucket(input.phase)).pipe(
    Match.when('terminal', () => 'terminal_ack' as const),
    Match.when('importing', () =>
      input.dispatchAttempts === null ? modeImplementation(input.mode) : ('unsupported' as const),
    ),
    Match.when('enrichment', () =>
      input.dispatchAttempts === null
        ? ('terminal_ack' as const)
        : ('enrichment_orchestrator' as const),
    ),
    Match.exhaustive,
  )
