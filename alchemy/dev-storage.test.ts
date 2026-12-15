import * as Output from 'alchemy/Output'
import { expect, test } from 'vitest'

import { productionStorage, useProductionStorage } from './dev-storage'

test('ordinary dev and deployments keep their existing storage', () => {
  expect(useProductionStorage(undefined, true)).toBe(false)
  expect(useProductionStorage(undefined, false)).toBe(false)
})

test('production storage requires explicit local-dev opt-in', () => {
  expect(useProductionStorage('prod', true)).toBe(true)
  expect(() => useProductionStorage('prod', false)).toThrow('only supported by alchemy dev')
  expect(() => useProductionStorage('production', true)).toThrow('must be prod')
  expect(() => useProductionStorage('', true)).toThrow('must be prod')
})

test('production storage uses external lookups rather than managed resources', () => {
  for (const resource of Object.values(productionStorage())) {
    expect(Output.isLookupExpr(resource)).toBe(true)
  }
})
