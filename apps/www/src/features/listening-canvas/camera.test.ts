import { expect, test } from 'vitest'

import { introView } from './camera'

test.each([
  { viewport: { width: 1237, height: 732 }, content: { width: 900, height: 850 }, dock: 64 },
  { viewport: { width: 390, height: 720 }, content: { width: 620, height: 1000 }, dock: 64 },
  { viewport: { width: 800, height: 400 }, content: { width: 900, height: 850 }, dock: 64 },
])(
  'fits the introduction between the page controls and dock: $viewport',
  ({ viewport, content, dock }) => {
    const view = introView(viewport, content, dock)
    const left = viewport.width / 2 - view.x * view.zoom
    const top = viewport.height / 2 - view.y * view.zoom

    expect(left).toBeGreaterThanOrEqual(24)
    expect(top).toBeGreaterThanOrEqual(72 - 1e-8)
    expect(left + content.width * view.zoom).toBeLessThanOrEqual(viewport.width - 24)
    expect(top + content.height * view.zoom).toBeLessThanOrEqual(viewport.height - dock - 24)
    expect(view.zoom).toBeLessThanOrEqual(0.85)
  },
)
