import { stableHash } from './stableHash'

export type ColourPair = {
  readonly deep: string
  readonly pale: string
}

const first: ColourPair = { deep: '#0a3d5c', pale: '#a9e4f7' }

const pairs: ReadonlyArray<ColourPair> = [
  first,
  { deep: '#1a44c4', pale: '#bfd9ff' },
  { deep: '#a63a12', pale: '#ffd98a' },
  { deep: '#2a2468', pale: '#f2b3d6' },
  { deep: '#2f6fa8', pale: '#eef8fd' },
  { deep: '#7a1f45', pale: '#ffc2a0' },
  { deep: '#07524f', pale: '#c9f2dd' },
]

export const colourPair = (slug: string, number: number | null = null): ColourPair =>
  pairs[(number ?? stableHash(slug)) % pairs.length] ?? first
