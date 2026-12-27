import { Effect } from 'effect'

import { deleteCatalogueEntity } from '@/services/catalogue-delete/service'

import type { MusicParent } from './guarded-statements'
import type { MusicWriteRequest } from './write-intent'

/** Existing hard deletion entry point for HTTP and music-entity service callers.
 * Delegates to the shared catalogue-delete service with the same revision,
 * receipt, operation name and stored outcome contract.
 */
export const deleteMusicEntity = Effect.fn('musicEntity.delete')(function* (
  target: MusicParent,
  write?: MusicWriteRequest,
) {
  return yield* deleteCatalogueEntity(target, write)
})
