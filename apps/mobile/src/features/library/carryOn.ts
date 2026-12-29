import type { PositionRecord } from '@gbfm/player'

export type CarryOnEntry<Mix> = { readonly mix: Mix; readonly position: number }

const barelyStarted = 60

const shown = 3

export const carryOnFrom = <Mix extends { readonly id: string }>(
  mixes: ReadonlyArray<Mix>,
  positions: ReadonlyMap<string, PositionRecord>,
): ReadonlyArray<CarryOnEntry<Mix>> =>
  mixes
    .flatMap((mix) => {
      const record = positions.get(mix.id)

      return record && record.position >= barelyStarted ? [{ mix, ...record }] : []
    })
    .sort((a, b) => b.updatedAt - a.updatedAt)
    .slice(0, shown)
