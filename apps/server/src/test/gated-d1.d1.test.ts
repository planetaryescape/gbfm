import { expect, test } from 'vitest'

import { d1 } from './d1'
import { gatedD1 } from './gated-d1'

test('batch waits for a matching bound statement after a nonmatching statement', async () => {
  const gate = gatedD1(d1, (query) => query.includes('oauth_resource'))
  let released = false

  const releaseGate = () => {
    if (released) return
    released = true
    gate.release()
  }

  const batch = gate.database.batch([
    gate.database.prepare("select 'first' as label"),
    gate.database.prepare("select ? as label, 'oauth_resource' as marker").bind('second'),
  ])

  const completion = batch.then(
    () => 'completed' as const,
    () => 'failed' as const,
  )

  try {
    const outcome = await Promise.race([gate.started.then(() => 'started' as const), completion])

    expect(outcome).toBe('started')
    releaseGate()

    const results = await batch
    expect(results).toHaveLength(2)
    expect(results[0]?.results).toEqual([{ label: 'first' }])
    expect(results[1]?.results).toEqual([{ label: 'second', marker: 'oauth_resource' }])
  } finally {
    releaseGate()
  }
})
