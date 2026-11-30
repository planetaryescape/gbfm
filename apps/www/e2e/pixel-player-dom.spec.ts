import { execFileSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'

import { expect, request, test, type Page, type TestInfo } from '@playwright/test'
import { Schema } from 'effect'

// Deterministic fullscreen-player and pixel-icon regression. The fixture bundle runs the real
// player core and views against an in-memory engine and membership adapter on a fake origin;
// only the production stylesheet is read from the runner's local build.

const origin = 'https://pixel-player.test'

const previewBase = process.env.GBFM_EFFECT_PREVIEW_BASE ?? 'http://127.0.0.1:4175'

let bundle = ''

let css = ''

const art = (width: number, height: number) =>
  `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><defs><linearGradient id="g" x2="1" y2="1"><stop offset="0" stop-color="#ff5fa2"/><stop offset="1" stop-color="#2f7dff"/></linearGradient></defs><rect width="100%" height="100%" fill="url(#g)"/><circle cx="${width / 2}" cy="${height / 2}" r="${Math.min(width, height) / 3}" fill="none" stroke="#fff" stroke-width="6"/></svg>`

const artwork = { square: art(1280, 1280), wide: art(1280, 720) }

test.use({ video: process.env.RECORD_E2E ? 'on' : 'retain-on-failure' })

test.beforeAll(async () => {
  const entry = fileURLToPath(
    new URL('../src/features/player/pixel-player-browser.test-support.ts', import.meta.url),
  )

  const program = `
    const result = await Bun.build({ entrypoints: [${JSON.stringify(entry)}], target: 'browser', format: 'esm' })
    if (!result.success || !result.outputs[0]) throw new Error('Pixel player fixture bundle failed')
    process.stdout.write(await result.outputs[0].text())
  `

  bundle = execFileSync('bun', ['-e', program], {
    cwd: fileURLToPath(new URL('..', import.meta.url)),
    encoding: 'utf8',
    maxBuffer: 32 * 1024 * 1024,
  })

  const context = await request.newContext({ baseURL: previewBase })

  try {
    const html = await (await context.get('/about')).text()

    const hrefs = [...html.matchAll(/<link[^>]+rel="stylesheet"[^>]+href="([^"]+\.css)"/g)].map(
      ([, href]) => href ?? '',
    )

    expect(hrefs.length).toBeGreaterThan(0)
    css = (await Promise.all(hrefs.map(async (href) => (await context.get(href)).text()))).join(
      '\n',
    )
  } finally {
    await context.dispose()
  }
})

test.beforeEach(async ({ page }) => {
  page.on('pageerror', (error) => console.error(`Pixel player fixture error: ${error.message}`))
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url())

    if (url.origin !== origin) return route.abort()

    if (url.pathname === '/art/square.svg' || url.pathname === '/art/wide.svg')
      return route.fulfill({
        contentType: 'image/svg+xml',
        body: artwork[url.pathname === '/art/wide.svg' ? 'wide' : 'square'],
      })

    if (url.pathname === '/')
      return route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html data-theme="dark" class="dark"><head><meta name="viewport" content="width=device-width, initial-scale=1"></head><body><div id="app"></div></body></html>',
      })

    return route.abort()
  })
})

const mount = async (page: Page, query = '') => {
  await page.goto(`${origin}/${query}`)
  await page.addStyleTag({
    content: `${css}\n.fixture-glyphs{display:grid;grid-template-columns:repeat(auto-fill,minmax(7rem,1fr));gap:.5rem;padding:1rem;list-style:none}.fixture-glyphs li{display:flex;align-items:center;gap:.5rem;font:12px monospace}`,
  })
  await page.addScriptTag({ content: bundle, type: 'module' })
  await expect(page.locator('body')).toHaveAttribute('data-ready', 'true')
  await expect(page.locator('[data-glyph]').first()).toBeVisible()
}

const playerDialog = (page: Page) => page.getByRole('dialog', { name: 'Now playing', exact: true })

const openPlayer = async (page: Page) => {
  await page.locator('#open-player').click()
  await expect(playerDialog(page)).toBeVisible()
  const image = playerDialog(page).locator('img.player-artwork')
  await expect
    .poll(() => image.evaluate((node: HTMLImageElement) => node.complete && node.naturalWidth))
    .toBeGreaterThan(0)
  // Dialog mount schedules starting styles on animation frames. A single zero-animation
  // read can precede that scheduling; require three settled frames before layout checks.
  await expect
    .poll(() =>
      page.locator('.native-player-panel').evaluate(async (node) => {
        for (let frame = 0; frame < 3; frame += 1) {
          await new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))
          if (
            node.hasAttribute('data-starting-style') ||
            node.hasAttribute('data-ending-style') ||
            node.getAnimations({ subtree: false }).length > 0 ||
            Math.abs(node.getBoundingClientRect().top) > 0.5
          )
            return false
        }
        return true
      }),
    )
    .toBe(true)

  return image
}

const engineLog = async (page: Page): Promise<ReadonlyArray<string>> => {
  const raw = await page.locator('body').getAttribute('data-engine')

  if (!raw) return []

  return Schema.decodeUnknownSync(
    Schema.fromJsonString(Schema.Struct({ log: Schema.Array(Schema.String) })),
  )(raw).log
}

const snap = async (page: Page, info: TestInfo, name: string) => {
  const path = info.outputPath(`${name}.png`)
  await page.screenshot({ path })
  await info.attach(name, { path, contentType: 'image/png' })
}

/** Every rendered icon follows the pixel grammar; brand marks and the hill curve are exempt. */
const auditIcons = (page: Page) =>
  page.evaluate(() => {
    const failures: Array<string> = []

    const exempt = (svg: SVGSVGElement) =>
      svg.classList.contains('hill-scrubber-art') || svg.closest('[data-brand]') !== null

    for (const svg of document.querySelectorAll('svg')) {
      if (exempt(svg)) continue

      const name =
        svg.closest('[data-glyph]')?.getAttribute('data-glyph') ?? svg.outerHTML.slice(0, 80)

      if (svg.getAttribute('viewBox') !== '0 0 24 24') failures.push(`${name}: viewBox`)

      if (svg.querySelector('circle, ellipse, rect[rx], rect[ry]')) failures.push(`${name}: curve`)

      for (const path of svg.querySelectorAll('path')) {
        const d = path.getAttribute('d') ?? ''
        const style = getComputedStyle(path)

        if (/[^MLHVZ\d\s.,-]/.test(d)) failures.push(`${name}: smooth path ${d.slice(0, 24)}`)

        if (style.stroke !== 'none') {
          if (style.strokeLinecap !== 'square')
            failures.push(`${name}: linecap ${style.strokeLinecap}`)

          if (style.strokeLinejoin !== 'miter')
            failures.push(`${name}: linejoin ${style.strokeLinejoin}`)
        }
      }
    }

    return failures
  })

test('the pixel glyph gallery and the open player contain no smooth icon fallback', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await mount(page)
  expect(await page.locator('[data-glyph] svg').count()).toBeGreaterThan(40)
  expect(await auditIcons(page)).toEqual([])
  await snap(page, info, 'glyph-gallery')
  await openPlayer(page)
  await page.getByRole('button', { name: /^Queue \(/ }).click()
  await expect(
    page
      .getByRole('dialog', { name: 'Queue', exact: true })
      .locator('[aria-label="Playback queue"]'),
  ).toBeVisible()
  expect(await auditIcons(page)).toEqual([])
  await snap(page, info, 'player-with-queue')
})

for (const viewport of [
  { name: 'desktop', width: 1440, height: 900, touch: false },
  { name: 'short-desktop', width: 1280, height: 600, touch: false },
  { name: 'mobile', width: 390, height: 844, touch: true },
] as const) {
  test.describe(`${viewport.name} layout`, () => {
    test.use({ hasTouch: viewport.touch })

    for (const artworkKind of ['square', 'wide'] as const) {
      test(`fullscreen artwork hugs ${artworkKind} art and controls fit on ${viewport.name}`, async ({
        page,
      }, info) => {
        await page.setViewportSize({ width: viewport.width, height: viewport.height })
        await mount(page, `?art=${artworkKind}`)
        const image = await openPlayer(page)
        const dialog = playerDialog(page)

        const frame = await image.evaluate((node: HTMLImageElement) => {
          const box = node.getBoundingClientRect()
          const stage = node.parentElement?.getBoundingClientRect()
          const style = getComputedStyle(node)

          return {
            ratio: box.width / box.height,
            natural: node.naturalWidth / node.naturalHeight,
            width: box.width,
            height: box.height,
            left: box.left,
            right: box.right,
            bottom: box.bottom,
            inStage:
              stage !== undefined &&
              box.left >= stage.left - 0.5 &&
              box.right <= stage.right + 0.5 &&
              box.top >= stage.top - 0.5 &&
              box.bottom <= stage.bottom + 0.5,
            rendering: style.imageRendering,
            fit: style.objectFit,
            shadow: style.boxShadow,
            radius: style.borderRadius,
          }
        })

        // The box (and so its shadow/frame) is the art itself, never a wider letterbox.
        expect(Math.abs(frame.ratio - frame.natural) / frame.natural).toBeLessThan(0.02)
        expect(frame.inStage).toBe(true)
        expect(frame.width).toBeGreaterThan(96)
        expect(frame.left).toBeGreaterThanOrEqual(0)
        expect(frame.right).toBeLessThanOrEqual(viewport.width)
        expect(frame.rendering).toBe('auto')
        expect(frame.fit).toBe('contain')
        expect(frame.shadow).not.toBe('none')
        expect(frame.radius).toBe('0px')

        const title = dialog.getByRole('link', { name: 'Pixel Frequencies', exact: true })
        const titleBox = await title.boundingBox()

        if (!titleBox) throw new Error('Missing now-playing title')
        expect(titleBox.y).toBeGreaterThanOrEqual(frame.bottom - 0.5)

        for (const name of ['Previous track', 'Pause', 'Next track']) {
          const control = dialog.getByRole('button', { name, exact: true })
          await expect(control).toBeVisible()
          await expect(control).toHaveCSS('border-radius', '0px')
          const box = await control.boundingBox()

          if (!box) throw new Error(`Missing ${name}`)
          expect(box.x).toBeGreaterThanOrEqual(0)
          expect(box.x + box.width).toBeLessThanOrEqual(viewport.width)
          expect(box.y).toBeGreaterThanOrEqual(0)
          expect(box.y + box.height).toBeLessThanOrEqual(viewport.height)
        }

        await expect(dialog.getByRole('button', { name: 'Add to favorites' })).toBeVisible()
        await expect(dialog.getByRole('button', { name: /^Queue \(3\)$/ })).toBeVisible()

        const queueToggleBox = await dialog
          .getByRole('button', { name: /^Queue \(3\)$/ })
          .boundingBox()

        if (!queueToggleBox) throw new Error('Missing queue toggle')

        expect(queueToggleBox.y).toBeGreaterThanOrEqual(0)
        expect(queueToggleBox.y + queueToggleBox.height).toBeLessThanOrEqual(viewport.height)
        await expect(dialog.getByRole('slider', { name: 'Volume' })).toBeVisible({
          visible: viewport.width >= 640,
        })
        await expect(dialog.locator('.hill-scrubber')).toBeVisible({
          visible: viewport.width < 640,
        })
        await expect(dialog.locator('.hill-scrubber-thumb')).toHaveCount(1)

        const overflow = await dialog
          .locator('section[aria-label="Now playing"]')
          .evaluate((node) => node.scrollWidth - node.clientWidth)

        expect(overflow).toBeLessThanOrEqual(0)
        await snap(page, info, `fullscreen-${viewport.name}-${artworkKind}`)
      })
    }
  })
}

test('fullscreen transport, seek, volume, favorite, queue and dismissal keep their semantics', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 1280, height: 800 })
  await mount(page)
  await openPlayer(page)
  const dialog = playerDialog(page)
  await expect
    .poll(() => page.evaluate(() => document.activeElement?.closest('dialog') !== null))
    .toBe(true)

  await dialog.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  await expect.poll(() => engineLog(page)).toContain('pause')
  await expect(dialog.locator('img.player-artwork')).toHaveAttribute('data-paused', '')

  const position = dialog.locator('input[aria-label="Playback position"]:not(.hill-scrubber-input)')
  await expect(position).toHaveCSS('border-radius', '0px')
  await position.focus()
  await page.keyboard.press('End')
  await expect.poll(() => engineLog(page)).toContain('seek:240')

  const volume = dialog.getByRole('slider', { name: 'Volume' })
  await expect(volume).toHaveCSS('border-radius', '0px')
  await volume.fill('40')
  await expect
    .poll(async () =>
      (await engineLog(page)).some((entry) => /^volume:0?\.4$|^volume:40$/.test(entry)),
    )
    .toBe(true)
  await dialog.getByRole('button', { name: 'Mute', exact: true }).click()
  await expect(dialog.getByRole('button', { name: 'Unmute', exact: true })).toBeVisible()

  await dialog.getByRole('button', { name: 'Add to favorites', exact: true }).click()
  await expect(
    dialog.getByRole('button', { name: 'Remove from favorites', exact: true }),
  ).toBeVisible()
  await expect(
    dialog.getByRole('button', { name: 'Remove from favorites', exact: true }).locator('path'),
  ).not.toHaveCSS('fill', 'none')
  await expect(page.locator('body')).toHaveAttribute('data-favorited', 'true')

  await dialog.getByRole('button', { name: 'Next track', exact: true }).click()
  await expect(dialog.getByRole('link', { name: 'Square Wave Sunday', exact: true })).toBeVisible()
  await expect.poll(() => engineLog(page)).toContain('replace:/audio/2.mp3')

  await dialog.getByRole('button', { name: /^Queue \(3\)$/ }).click()
  const queue = page
    .getByRole('dialog', { name: 'Queue', exact: true })
    .locator('[aria-label="Playback queue"]')
  await expect(queue).toBeVisible()
  await expect(
    queue.getByRole('button', { name: 'Move Eight Bit Dub up', exact: true }),
  ).toBeVisible()
  await snap(page, info, 'interactions-queue')
  await page.keyboard.press('Escape')
  await expect(queue).not.toBeVisible()
  await expect(dialog).toBeVisible()

  await page.keyboard.press('Escape')
  await expect(dialog).not.toBeVisible()
  await expect(page.locator('#open-player')).toBeFocused()
})

test('mobile fullscreen keeps the hill scrubber keyboard semantics and the collapse handle', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await mount(page)
  await openPlayer(page)
  const dialog = playerDialog(page)
  const hill = dialog.locator('.hill-scrubber-input')
  await hill.focus()
  await page.keyboard.press('Home')
  await expect(hill).toHaveValue('0')
  await page.keyboard.press('End')
  await expect(hill).toHaveValue('240')
  await expect.poll(() => engineLog(page)).toContain('seek:240')
  await expect(dialog.locator('.hill-scrubber-thumb')).toHaveAttribute('x', '258')
  await snap(page, info, 'mobile-hill-end')
  await dialog.getByRole('button', { name: 'Collapse player', exact: true }).click()
  await expect(dialog).not.toBeVisible()
})

test.describe('mobile touch input', () => {
  test.use({ hasTouch: true })

  test('pointer and touch pulls preserve drag cancellation and dismissal semantics', async ({
    page,
    browserName,
  }) => {
    test.skip(browserName !== 'chromium', 'Native touch dragging uses Chromium CDP')
    await page.setViewportSize({ width: 390, height: 844 })
    await mount(page)
    await openPlayer(page)
    const dialog = playerDialog(page)
    const panel = dialog.locator('.native-player-panel')
    const stage = dialog.locator('.player-art-stage')
    const bounds = await stage.boundingBox()

    if (!bounds) throw new Error('Missing artwork drag surface')
    const x = bounds.x + bounds.width / 2
    const y = bounds.y + Math.min(24, bounds.height / 2)
    await page.mouse.move(x, y)
    await page.mouse.down()
    await expect(panel).toHaveAttribute('data-dragging', '')
    await page.mouse.move(x, y + 80, { steps: 5 })
    await expect.poll(async () => (await panel.boundingBox())?.y).toBeCloseTo(80)
    await page.mouse.up()
    await expect(panel).not.toHaveAttribute('data-dragging')
    await expect.poll(async () => (await panel.boundingBox())?.y).toBeCloseTo(0)
    await expect(dialog).toBeVisible()

    const handle = dialog.getByRole('button', { name: 'Collapse player', exact: true })
    const handleBounds = await handle.boundingBox()

    if (!handleBounds) throw new Error('Missing collapse drag handle')

    const touchX = handleBounds.x + handleBounds.width / 2
    const touchY = handleBounds.y + handleBounds.height / 2
    const session = await page.context().newCDPSession(page)

    try {
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: touchX, y: touchY }],
      })
      await expect(panel).toHaveAttribute('data-dragging', '')

      for (const offset of [60, 120, 180, 240]) {
        await session.send('Input.dispatchTouchEvent', {
          type: 'touchMove',
          touchPoints: [{ x: touchX, y: touchY + offset }],
        })
      }

      await expect.poll(async () => (await panel.boundingBox())?.y).toBeCloseTo(240)
      await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
      await expect(dialog).not.toBeVisible()
      await expect(page.locator('#open-player')).toBeFocused()
    } finally {
      await session.detach()
    }
  })
})
