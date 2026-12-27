import { expect, test } from '@playwright/test'

import { navigationStyles } from '../src/features/navigation/styles'

const menuFixture = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      :root { --foreground: #d7e3ea; }
      * { box-sizing: border-box; }
      body { margin: 0; background: #08202c; color: var(--foreground); font-family: monospace; }
      ${navigationStyles}
      .menu-sheet {
        position: fixed;
        inset-inline: 0;
        bottom: 0;
        height: 20rem;
        background: var(--background, #08202c);
      }
      .menu-sheet header {
        position: relative;
        display: flex;
        flex-shrink: 0;
        justify-content: center;
        align-items: center;
        min-height: 3rem;
      }
    </style>
  </head>
  <body>
    <div class="station-navigation">
      <div class="menu-sheet">
        <header class="player-drag-surface">
          <span class="menu-grip" aria-hidden="true"></span>
        </header>
      </div>
    </div>
  </body>
</html>`

test('mobile menu drag grip renders visibly at its baseline size and color', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.setContent(menuFixture)

  const grip = page.locator('.menu-sheet .menu-grip')
  await expect(grip).toBeVisible()
  await expect(page.locator('.menu-sheet .player-drag-grip')).toHaveCount(0)

  const geometry = await grip.evaluate((element) => {
    const style = getComputedStyle(element)
    const rect = element.getBoundingClientRect()
    const header = element.parentElement?.getBoundingClientRect()

    return {
      display: style.display,
      width: style.width,
      height: style.height,
      background: style.backgroundColor,
      opacity: style.opacity,
      transition: style.transition,
      rect: [rect.left, rect.top, rect.width, rect.height],
      headerCenter: header ? header.left + header.width / 2 : null,
      gripCenter: rect.left + rect.width / 2,
    }
  })

  expect(geometry.display).toBe('block')
  expect(geometry.width).toBe('40px')
  expect(geometry.height).toBe('4px')
  expect(geometry.background).toBe('rgb(215, 227, 234)')
  expect(geometry.opacity).toBe('0.35')
  expect(geometry.transition).toContain('opacity 0.16s ease-out')
  expect(geometry.transition).toContain('transform 0.32s cubic-bezier(0.22, 1, 0.36, 1)')
  expect(geometry.rect[2]).toBe(40)
  expect(geometry.rect[3]).toBe(4)
  expect(geometry.gripCenter).toBeCloseTo(geometry.headerCenter ?? Number.NaN, 0)
})
