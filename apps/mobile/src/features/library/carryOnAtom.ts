import { loadPosition } from '@gbfm/player'
import { Effect } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { runAppEffect } from '@/runtime'
import { mixesAtom, type Mix } from '@/store/atoms/mixes'

import { carryOnFrom } from './carryOn'

const loadPositions = (mixes: ReadonlyArray<Mix>) =>
  Effect.forEach(
    mixes,
    ({ id }) =>
      loadPosition(id).pipe(
        Effect.orElseSucceed(() => null),
        Effect.map((record) => (record ? [[id, record] as const] : [])),
      ),
    { concurrency: 8 },
  ).pipe(Effect.map((records) => new Map(records.flat())))

/** Positions the player already keeps on this device. Drafts never have one. */
export const carryOnAtom = Atom.make((get) =>
  get
    .result(mixesAtom)
    .pipe(
      Effect.flatMap((mixes) =>
        Effect.promise(() => runAppEffect(loadPositions(mixes))).pipe(
          Effect.map((positions) => carryOnFrom(mixes, positions)),
        ),
      ),
    ),
)
