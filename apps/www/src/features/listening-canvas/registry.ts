import type { CanvasDefinition } from './contracts'

const loaders = new Map<string, () => Promise<CanvasDefinition>>([
  ['boneless', () => import('./boneless').then(({ boneless }) => boneless)],
])

export const hasCanvas = (name: string) => loaders.has(name)

export const loadCanvas = (name: string) => loaders.get(name)?.() ?? Promise.resolve(null)
