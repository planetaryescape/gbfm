import type { ListeningDocument, SavedMix } from '@gbfm/api/listening'
import { Effect, type Redacted } from 'effect'

import { signedInApi, type GroupClient } from './client'
import { LibraryConflict, libraryRequest, LibraryUnavailable } from './libraryRequest'

export type PileEntry = SavedMix

export type PileChange = Partial<Pick<PileEntry, 'notes' | 'status' | 'published'>>

export type PileItem = { readonly url: string; readonly title: string }

type PileClient = GroupClient<'listening'>

const confirmed = <E, R>(request: Effect.Effect<{ readonly success: boolean }, E, R>) =>
  request.pipe(
    Effect.flatMap(({ success }) =>
      success ? Effect.void : Effect.fail(new LibraryUnavailable()),
    ),
  )

export const loadPile = Effect.fn('Pile.load')((token: Redacted.Redacted) =>
  libraryRequest(
    signedInApi('listening', token).pipe(
      Effect.flatMap((client) => client.library()),
      Effect.map((document: ListeningDocument) => document.mixes),
    ),
  ),
)

export const editPileEntryWith = Effect.fn('Pile.edit')(function* (
  client: Pick<PileClient, 'editMix'>,
  entry: PileEntry,
  change: PileChange,
) {
  const { id, version, title, notes, status, published } = entry

  if (!version) return yield* new LibraryConflict()

  return yield* libraryRequest(
    confirmed(
      client.editMix({
        params: { id },
        payload: { expectedVersion: version, title, notes, status, published, ...change },
      }),
    ),
  )
})

export const deletePileEntryWith = Effect.fn('Pile.delete')(function* (
  client: Pick<PileClient, 'deleteMix'>,
  { id, version }: PileEntry,
) {
  if (!version) return yield* new LibraryConflict()

  return yield* libraryRequest(
    confirmed(client.deleteMix({ params: { id }, payload: { expectedVersion: version } })),
  )
})

const pileClient = (token: Redacted.Redacted) => libraryRequest(signedInApi('listening', token))

export const editPileEntry = (token: Redacted.Redacted, entry: PileEntry, change: PileChange) =>
  Effect.flatMap(pileClient(token), (client) => editPileEntryWith(client, entry, change))

export const deletePileEntry = (token: Redacted.Redacted, entry: PileEntry) =>
  Effect.flatMap(pileClient(token), (client) => deletePileEntryWith(client, entry))

export const addToPile = Effect.fn('Pile.add')(
  (token: Redacted.Redacted, items: ReadonlyArray<PileItem>) =>
    Effect.flatMap(pileClient(token), (client) =>
      libraryRequest(confirmed(client.save({ payload: { items } }))),
    ),
)

export const previewPileLink = Effect.fn('Pile.preview')((token: Redacted.Redacted, url: string) =>
  Effect.flatMap(pileClient(token), (client) =>
    libraryRequest(client.preview({ payload: { url } })),
  ),
)
