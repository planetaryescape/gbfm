import { readFileSync } from 'node:fs'

import { describe, expect, it } from 'vitest'

const css = readFileSync(new URL('./spotlight.css', import.meta.url), 'utf8')

const rules = Array.from(css.matchAll(/([^{}]+)\{([^{}]*)\}/g)).map(([, selector, body]) => ({
  selector: (selector ?? '').trim(),
  body: body ?? '',
}))

describe('spotlight music card groups', () => {
  const subgridCards = rules.filter(
    ({ selector, body }) =>
      selector.endsWith('.rich-content-music-card') && body.includes('grid-template-rows: subgrid'),
  )

  it('aligns cards through subgrids at both breakpoints', () => {
    expect(subgridCards).toHaveLength(2)
  })

  it('lifts the card containment that would turn a subgrid back into an independent grid', () => {
    for (const { body } of subgridCards) expect(body).toContain('content-visibility: visible')
  })

  it('keeps the wrapper between group and card in the same subgrid chain', () => {
    const wrappers = rules.filter(
      ({ selector, body }) =>
        selector.endsWith('> .spotlight-reference-card') &&
        body.includes('grid-template-rows: subgrid'),
    )

    expect(wrappers.length).toBeGreaterThanOrEqual(2)
  })
})
