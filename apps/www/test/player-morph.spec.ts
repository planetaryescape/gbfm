import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { expect, type Page, test, type TestInfo } from '@playwright/test'

const build = promisify(execFile)

const playerCss = readFileSync(
  fileURLToPath(new URL('../src/styles/player.css', import.meta.url)),
  'utf8',
)

const artwork =
  "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='256' height='256'%3E%3Crect width='256' height='256' fill='%23152c3a'/%3E%3C/svg%3E"

const baseCss = `
  :root {
    --background: #08202c;
    --foreground: #d7e3ea;
    --primary: #77c5df;
    --muted-foreground: #8aa;
    --border: #345;
    --popover: #111;
    --popover-foreground: #fff;
    --radius-control: 4px;
    --radius-surface: 4px;
    --radius-artwork: 4px;
  }
  * { box-sizing: border-box; }
  body { margin: 0; background: var(--background); color: var(--foreground); font-family: monospace; }
  button { color: inherit; background: transparent; border: 0; }
  .btn { display: inline-flex; align-items: center; justify-content: center; }
`

const titleCss = `
  .mix-detail {
    display: grid;
    grid-template-columns: minmax(0, 1fr) 352px;
    gap: 48px;
    width: 1152px;
    margin: 0 auto;
    padding: 24px 16px;
    align-items: start;
  }
  .mix-main {
    width: auto;
    min-width: 0;
    margin-inline: 0;
    padding: 0;
    overflow: visible;
  }
  .mix-detail header { display: flex; gap: 32px; align-items: flex-start; }
  .mix-detail header .artwork {
    width: 256px;
    height: 256px;
    flex-shrink: 0;
    display: block;
    background: #152c3a;
  }
  .mix-detail header > div { width: 434px; min-width: 0; }
  .mix-detail header h1 {
    margin: 0;
    width: 434px;
    color: #90cbdf;
    font-family: monospace;
    font-size: 48px;
    font-weight: 900;
    line-height: 48px;
    letter-spacing: -2.4px;
    overflow-wrap: break-word;
  }
  .mix-detail header p { margin: 12px 0 0; }
  .mix-progress { margin-top: 24px; width: 720px; }
  .mix-progress button[aria-label="Open full player"] {
    width: 44px;
    height: 44px;
    padding: 0;
    flex: 0 0 44px;
  }
  .player-drag-header { min-height: 44px; }
  .player-collapse { width: 44px; height: 44px; padding: 0; }
  .player-details > .relative { width: 32px; height: 32px; flex: 0 0 32px; }
  .player-details > :first-child { min-width: 0; flex: 1; }
  .player-title { color: #90cbdf; }
  .player-panel { position: fixed; inset: 0; }
  .player-readout, .player-transport, .player-footer { display: none; }
`

const chatIcon = (path: string) =>
  `<svg viewBox="0 0 24 24" width="24" height="24"><path d="${path}" fill="none" stroke="currentColor" stroke-width="2"/></svg>`

const titleFixture = (title: string) => `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>${playerCss}\n${baseCss}\n${titleCss}</style>
  </head>
  <body>
    <main>
      <article class="mix-detail">
        <div class="mix-main">
          <header>
            <div class="artwork"></div>
            <div><h1>${title}</h1><p>Guide Fari</p></div>
          </header>
          <div class="mix-progress">
            <div class="mix-progress-rail">
              <div class="player-scrubber-desktop"></div>
              <button type="button" aria-label="Open full player" class="btn">
                ${chatIcon('M14 5H19V10 M19 5L13 11 M10 19H5V14 M5 19L11 13')}
              </button>
            </div>
          </div>
        </div>
        <aside class="mix-tracklist"></aside>
      </article>
    </main>
    <dialog id="fullscreen-player" popover="manual" style="min-width:100vw;min-height:100dvh;position:fixed;inset:0;width:0;height:0;max-width:none;max-height:none;margin:0;padding:0;border:0;overflow:visible;background:transparent;color:inherit">
      <div class="player-panel native-player-panel" style="position:fixed;inset:0">
        <section class="player-canvas">
          <div class="player-drag-header">
            <button type="button" aria-label="Collapse player" class="btn player-collapse">
              ${chatIcon('M18 11H13V6 M19 5L13 11 M6 13H11V18 M5 19L11 13')}
            </button>
          </div>
          <div class="player-viewport">
            <div class="player-deck">
              <div class="player-art-stage">
                <img class="artwork player-artwork" src="${artwork}" alt="" />
              </div>
              <div class="player-details">
                <div><a class="player-title" href="#">${title}</a></div>
                <div class="relative"></div>
              </div>
            </div>
          </div>
        </section>
      </div>
    </dialog>
  </body>
</html>`

const scrubberFixture = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>${playerCss}\n${baseCss}
      .mix-progress { margin-top: 0; }
      .mix-progress button { width: 44px; height: 44px; flex: 0 0 44px; padding: 0; }
    </style>
  </head>
  <body>
    <div style="width: 390px; padding: 16px">
      <div class="mix-progress">
        <div class="mix-progress-rail">
          <div class="player-touch-scrubber" id="scrubber" style="--position: 0.314; --chapter-cuts: none">
            <div class="player-touch-surface">
              <div class="player-touch-rail"><div class="player-touch-played"></div></div>
              <div class="player-touch-thumb"></div>
              <input class="player-touch-input" type="range" aria-label="Playback position" />
            </div>
            <div class="player-touch-times">
              <span class="player-touch-time-current">0:00</span>
              <span class="player-touch-time-total">/ 0:30</span>
            </div>
          </div>
          <button type="button" aria-label="Open full player"></button>
        </div>
      </div>
    </div>
  </body>
</html>`

const touchScrubberMarkup = `
  <div class="player-touch-scrubber" style="--position: 0.314; --chapter-cuts: none">
    <div class="player-touch-surface">
      <div class="player-touch-rail"><div class="player-touch-played"></div></div>
      <div class="player-touch-thumb"></div>
      <input class="player-touch-input" type="range" aria-label="Playback position" min="0" max="30" step="0.1" value="9.42" />
    </div>
    <div class="player-touch-times">
      <span class="player-touch-time-current">0:09</span>
      <span class="player-touch-time-total">/ 0:30</span>
    </div>
  </div>`

const mobileMorphCss = `
  body { width: 390px; }
  .mix-detail { padding: 16px; }
  .mix-detail header { display: flex; gap: 16px; align-items: flex-start; }
  .mix-detail header .artwork { width: 96px; height: 96px; flex: 0 0 96px; display: block; }
  .mix-detail header > div { min-width: 0; flex: 1; }
  .mix-detail header h1 {
    margin: 0;
    color: #90cbdf;
    font-size: 32px;
    line-height: 36px;
    overflow-wrap: break-word;
  }
  .mix-detail header p { margin: 8px 0 0; }
  .mix-progress { margin-top: 24px; }
  .mix-progress-rail { display: flex; align-items: center; gap: 8px; }
  .mix-progress-rail > .player-touch-scrubber { flex: 1; min-width: 0; }
  .mix-progress-rail > button { width: 44px; height: 44px; flex: 0 0 44px; padding: 0; }
  .player-panel { position: fixed; inset: 0; }
  .player-collapse { width: 44px; height: 44px; padding: 0; }
`

const mobileMorphFixture = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>${playerCss}\n${baseCss}\n${mobileMorphCss}</style>
  </head>
  <body>
    <main>
      <article class="mix-detail">
        <div class="mix-main">
          <header>
            <div class="artwork"></div>
            <div><h1>gb#55 - ambient, hip hop, bass, alternative</h1><p>Guide Fari</p></div>
          </header>
          <div class="mix-progress">
            <div class="mix-progress-rail">
              ${touchScrubberMarkup}
              <button type="button" aria-label="Open full player" class="btn">
                ${chatIcon('M14 5H19V10 M19 5L13 11 M10 19H5V14 M5 19L11 13')}
              </button>
            </div>
          </div>
        </div>
        <aside class="mix-tracklist"></aside>
      </article>
    </main>
    <dialog id="fullscreen-player" popover="manual" style="min-width:100vw;min-height:100dvh;position:fixed;inset:0;width:0;height:0;max-width:none;max-height:none;margin:0;padding:0;border:0;overflow:visible;background:transparent;color:inherit">
      <div class="player-panel native-player-panel" style="position:fixed;inset:0">
        <section class="player-canvas">
          <div class="player-drag-header">
            <button type="button" aria-label="Collapse player" class="btn player-collapse">
              ${chatIcon('M18 11H13V6 M19 5L13 11 M6 13H11V18 M5 19L11 13')}
            </button>
          </div>
          <div class="player-viewport">
            <div class="player-deck">
              <div class="player-art-stage">
                <img class="artwork player-artwork" src="${artwork}" alt="" />
              </div>
              <div class="player-details">
                <div><a class="player-title" href="#">gb#55 - ambient, hip hop, bass, alternative</a></div>
              </div>
              <div class="player-scrubber">
                ${touchScrubberMarkup}
              </div>
            </div>
          </div>
        </section>
      </div>
    </dialog>
  </body>
</html>`

const bundle = async (info: TestInfo) => {
  const entry = fileURLToPath(new URL('./player-morph/client.ts', import.meta.url))
  const output = info.outputPath('player-morph.js')
  await build('bun', ['build', entry, '--target=browser', '--format=iife', `--outfile=${output}`])

  return output
}

const prepareTitle = async (page: Page, info: TestInfo, title: string) => {
  await page.setViewportSize({ width: 1494, height: 889 })
  await page.setContent(titleFixture(title))
  await page.addScriptTag({ path: await bundle(info) })
}

const box = async (page: Page, selector: string) => {
  const element = page.locator(selector).first()
  const bounds = await element.boundingBox()

  if (!bounds) throw new Error(`Missing visible box for ${selector}`)

  return bounds
}

const animationOpacity = (page: Page, selector: string) =>
  page
    .locator(selector)
    .first()
    .evaluate((element) => Number(getComputedStyle(element).opacity))

const setAnimationsTime = async (page: Page, time: number) => {
  await page.evaluate((currentTime) => {
    for (const animation of document.getAnimations()) {
      animation.pause()
      animation.currentTime = currentTime
    }
  }, time)
}

const resumeAnimations = async (page: Page) => {
  await page.evaluate(() => {
    for (const animation of document.getAnimations()) animation.play()
  })
}

const expectNoHorizontalOverflow = async (page: Page) => {
  const width = await page.evaluate(() => ({
    client: document.documentElement.clientWidth,
    scroll: document.documentElement.scrollWidth,
  }))

  expect(width.scroll).toBeLessThanOrEqual(width.client)
}

test('long wrapped title morphs through bounded frames and hands off without a jump', async ({
  page,
}, info) => {
  await prepareTitle(page, info, 'gb#55 - ambient, hip hop, bass, alternative')

  const sourceBox = await box(page, '.mix-detail header h1')

  const sourceLines = await page.evaluate(() => {
    const element = document.querySelector('.mix-detail header h1')

    if (!element) return 0

    const range = document.createRange()
    range.selectNodeContents(element)

    return Array.from(range.getClientRects()).length
  })

  expect(sourceLines).toBeGreaterThan(1)

  await page.getByRole('button', { name: 'Open full player' }).click()
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-player-morph'))
  await page.waitForSelector('dialog#fullscreen-player > h1[aria-hidden="true"]')
  await setAnimationsTime(page, 260)

  const opened = await page.evaluate(() => {
    const title = document.querySelector('.player-title')
    const ghost = document.querySelector('dialog#fullscreen-player > h1')

    if (!(title instanceof HTMLElement) || !(ghost instanceof HTMLElement))
      throw new Error('Missing title elements')

    return {
      ghostOpacity: Number(getComputedStyle(ghost).opacity),
      titleOpacity: Number(getComputedStyle(title).opacity),
      title: title.getBoundingClientRect().toJSON(),
      ghost: ghost.getBoundingClientRect().toJSON(),
    }
  })

  expect(opened.ghost.left).toBeCloseTo(sourceBox.x, 0)
  expect(opened.ghost.top).toBeCloseTo(sourceBox.y, 0)
  expect(opened.ghost.width).toBeCloseTo(sourceBox.width, 0)
  expect(opened.ghost.height).toBeCloseTo(sourceBox.height, 0)
  expect(opened.ghostOpacity).toBeGreaterThan(0)
  expect(opened.ghostOpacity).toBeLessThan(1)
  expect(opened.titleOpacity).toBeGreaterThan(0)
  expect(opened.titleOpacity).toBeLessThan(1)
  expect(opened.title.width).toBeLessThanOrEqual(sourceBox.width * 1.25)
  await expectNoHorizontalOverflow(page)

  await setAnimationsTime(page, 679)
  expect(await animationOpacity(page, 'dialog#fullscreen-player > h1')).toBeLessThan(0.05)
  expect(await animationOpacity(page, '.player-title')).toBeGreaterThan(0.95)
  await resumeAnimations(page)
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-player-morph'))
  await expect(page.locator('dialog#fullscreen-player > h1')).toHaveCount(0)

  await page.getByRole('button', { name: 'Collapse player' }).click()
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-player-morph'))
  await page.waitForSelector('dialog#fullscreen-player > h1[aria-hidden="true"]')
  await setAnimationsTime(page, 130)

  const closing = await page.evaluate(() => {
    const title = document.querySelector('.player-title')
    const ghost = document.querySelector('dialog#fullscreen-player > h1')

    if (!(title instanceof HTMLElement) || !(ghost instanceof HTMLElement))
      throw new Error('Missing title elements')

    return {
      ghostOpacity: Number(getComputedStyle(ghost).opacity),
      titleOpacity: Number(getComputedStyle(title).opacity),
      title: title.getBoundingClientRect().toJSON(),
    }
  })

  expect(closing.title.width).toBeLessThanOrEqual(sourceBox.width * 1.25)
  expect(closing.ghostOpacity).toBeLessThan(0.05)
  expect(closing.titleOpacity).toBeGreaterThan(0.95)
  await expectNoHorizontalOverflow(page)

  await setAnimationsTime(page, 519)

  const handoff = await page.evaluate(() => {
    const ghost = document.querySelector('dialog#fullscreen-player > h1')
    const title = document.querySelector('.player-title')

    if (!(ghost instanceof HTMLElement) || !(title instanceof HTMLElement))
      throw new Error('Missing title elements')

    return {
      ghost: ghost.getBoundingClientRect().toJSON(),
      ghostOpacity: Number(getComputedStyle(ghost).opacity),
      titleOpacity: Number(getComputedStyle(title).opacity),
    }
  })

  expect(handoff.ghost.left).toBeCloseTo(sourceBox.x, 0)
  expect(handoff.ghost.top).toBeCloseTo(sourceBox.y, 0)
  expect(handoff.ghost.width).toBeCloseTo(sourceBox.width, 0)
  expect(handoff.ghost.height).toBeCloseTo(sourceBox.height, 0)
  expect(handoff.ghostOpacity).toBeGreaterThan(0.98)
  expect(handoff.titleOpacity).toBeLessThan(0.02)
  await resumeAnimations(page)
  await page.waitForFunction(
    () => !document.querySelector('dialog#fullscreen-player')?.matches(':popover-open'),
  )

  const settled = await page.evaluate(() => {
    const h1 = document.querySelector('.mix-detail header h1')

    if (!(h1 instanceof HTMLElement)) throw new Error('Missing page title')

    return {
      box: h1.getBoundingClientRect().toJSON(),
      visibility: getComputedStyle(h1).visibility,
      morph: document.documentElement.hasAttribute('data-player-morph'),
      ghostCount: document.querySelectorAll('dialog#fullscreen-player > h1').length,
    }
  })

  expect(settled.visibility).toBe('visible')
  expect(settled.morph).toBe(false)
  expect(settled.ghostCount).toBe(0)
  expect(settled.box.left).toBeCloseTo(sourceBox.x, 0)
  expect(settled.box.top).toBeCloseTo(sourceBox.y, 0)
  expect(settled.box.width).toBeCloseTo(sourceBox.width, 0)
  expect(settled.box.height).toBeCloseTo(sourceBox.height, 0)
})

test('mobile touch rail morphs between page and player without doubling or jumping', async ({
  page,
}, info) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.setContent(mobileMorphFixture)
  await page.addScriptTag({ path: await bundle(info) })

  const source = await box(page, '.mix-progress .player-touch-scrubber')

  const readRail = () =>
    page.evaluate(() => {
      const sourceElement = document.querySelector('.mix-progress .player-touch-scrubber')
      const targetElement = document.querySelector('.player-deck .player-touch-scrubber')

      if (!(sourceElement instanceof HTMLElement) || !(targetElement instanceof HTMLElement))
        throw new Error('Missing touch rail elements')

      const surface = targetElement.querySelector('.player-touch-surface')

      if (!(surface instanceof HTMLElement)) throw new Error('Missing touch rail surface')

      const rect = (element: Element) => element.getBoundingClientRect().toJSON()

      return {
        sourceVisibility: getComputedStyle(sourceElement).visibility,
        targetVisibility: getComputedStyle(targetElement).visibility,
        source: rect(sourceElement),
        target: rect(targetElement),
        surfaceHeight: rect(surface).height,
        morph: document.documentElement.hasAttribute('data-player-morph'),
        width: {
          client: document.documentElement.clientWidth,
          scroll: document.documentElement.scrollWidth,
        },
      }
    })

  await page.getByRole('button', { name: 'Open full player' }).click()
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-player-morph'))
  await setAnimationsTime(page, 0)

  const openedStart = await readRail()

  expect(openedStart.sourceVisibility).toBe('hidden')
  expect(openedStart.targetVisibility).toBe('visible')
  expect(openedStart.target.left).toBeCloseTo(source.x, 0)
  expect(openedStart.target.top).toBeCloseTo(source.y, 0)
  expect(openedStart.target.width).toBeCloseTo(source.width, 0)
  expect(openedStart.surfaceHeight).toBeGreaterThanOrEqual(44)
  expect(openedStart.width.scroll).toBeLessThanOrEqual(openedStart.width.client)

  await setAnimationsTime(page, 340)

  const openedMid = await readRail()

  expect(openedMid.sourceVisibility).toBe('hidden')
  expect(openedMid.target.left).toBeGreaterThan(openedStart.target.left + 1)
  expect(openedMid.target.width).toBeGreaterThan(openedStart.target.width + 1)
  expect(openedMid.target.right).toBeLessThanOrEqual(390)
  expect(openedMid.width.scroll).toBeLessThanOrEqual(openedMid.width.client)

  await setAnimationsTime(page, 679)

  const openedEnd = await readRail()

  expect(openedEnd.sourceVisibility).toBe('hidden')
  expect(openedEnd.target.width).toBeGreaterThan(source.width + 10)
  expect(openedEnd.target.right).toBeLessThanOrEqual(390)
  expect(openedEnd.surfaceHeight).toBeGreaterThanOrEqual(44)
  await expectNoHorizontalOverflow(page)

  await resumeAnimations(page)
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-player-morph'))

  const openFinalTarget = (await readRail()).target

  await page.getByRole('button', { name: 'Collapse player' }).click()
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-player-morph'))
  await setAnimationsTime(page, 130)

  const closingMid = await readRail()

  expect(closingMid.sourceVisibility).toBe('hidden')
  expect(closingMid.targetVisibility).toBe('visible')
  expect(closingMid.target.width).toBeLessThan(openFinalTarget.width)
  expect(closingMid.target.width).toBeGreaterThan(source.width)
  expect(closingMid.width.scroll).toBeLessThanOrEqual(closingMid.width.client)

  await setAnimationsTime(page, 519)

  const closingEnd = await readRail()

  expect(closingEnd.sourceVisibility).toBe('hidden')
  expect(closingEnd.target.left).toBeCloseTo(source.x, 0)
  expect(closingEnd.target.top).toBeCloseTo(source.y, 0)
  expect(closingEnd.target.width).toBeCloseTo(source.width, 0)
  expect(closingEnd.surfaceHeight).toBeGreaterThanOrEqual(44)
  await expectNoHorizontalOverflow(page)

  await resumeAnimations(page)
  await page.waitForFunction(
    () => !document.querySelector('dialog#fullscreen-player')?.matches(':popover-open'),
  )

  const settled = await readRail()

  expect(settled.morph).toBe(false)
  expect(settled.sourceVisibility).toBe('visible')
  expect(settled.source.left).toBeCloseTo(source.x, 0)
  expect(settled.source.top).toBeCloseTo(source.y, 0)
  expect(settled.source.width).toBeCloseTo(source.width, 0)
  await expectNoHorizontalOverflow(page)
})

test('short title keeps the direct text morph without a ghost', async ({ page }, info) => {
  await prepareTitle(page, info, 'gb#63')
  await page.getByRole('button', { name: 'Open full player' }).click()
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-player-morph'))
  expect(await page.locator('dialog#fullscreen-player > h1').count()).toBe(0)
  expect(
    await page.locator('.player-title').evaluate(() => document.getAnimations().length),
  ).toBeGreaterThan(0)
  await page.waitForFunction(() => !document.documentElement.hasAttribute('data-player-morph'))

  await page.getByRole('button', { name: 'Collapse player' }).click()
  await page.waitForFunction(() => document.documentElement.hasAttribute('data-player-morph'))
  expect(await page.locator('dialog#fullscreen-player > h1').count()).toBe(0)
  await page.waitForFunction(
    () => !document.querySelector('dialog#fullscreen-player')?.matches(':popover-open'),
  )
  expect(await page.locator('dialog#fullscreen-player > h1').count()).toBe(0)
  expect(
    await page
      .locator('.mix-detail header h1')
      .evaluate((element) => getComputedStyle(element).visibility),
  ).toBe('visible')
})

test('reduced motion skips the title morph and still opens and closes the player', async ({
  page,
}, info) => {
  await prepareTitle(page, info, 'gb#55 - ambient, hip hop, bass, alternative')
  await page.emulateMedia({ reducedMotion: 'reduce' })

  await page.getByRole('button', { name: 'Open full player' }).click()
  expect(
    await page
      .locator('dialog#fullscreen-player')
      .evaluate((element) => element.matches(':popover-open')),
  ).toBe(true)
  expect(await page.locator('dialog#fullscreen-player > h1').count()).toBe(0)
  expect(
    await page.evaluate(() => document.documentElement.hasAttribute('data-player-morph')),
  ).toBe(false)
  expect(
    await page.locator('.player-title').evaluate((element) => element.getAnimations().length),
  ).toBe(0)

  await page.getByRole('button', { name: 'Collapse player' }).click()
  await page.waitForFunction(
    () => !document.querySelector('dialog#fullscreen-player')?.matches(':popover-open'),
  )
  expect(await page.locator('dialog#fullscreen-player > h1').count()).toBe(0)
  expect(
    await page
      .locator('.mix-detail header h1')
      .evaluate((element) => getComputedStyle(element).visibility),
  ).toBe('visible')
})

test('mobile flat seek rail stays inside the viewport at every progress position', async ({
  page,
}) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await page.setContent(scrubberFixture)

  const observations = await page.evaluate(async () => {
    const scrubber = document.querySelector('#scrubber')
    const surface = scrubber?.querySelector('.player-touch-surface')
    const rail = scrubber?.querySelector('.player-touch-rail')
    const thumb = scrubber?.querySelector('.player-touch-thumb')
    const played = scrubber?.querySelector('.player-touch-played')
    const input = scrubber?.querySelector('input')

    if (
      !(scrubber instanceof HTMLElement) ||
      !(surface instanceof HTMLElement) ||
      !(rail instanceof HTMLElement) ||
      !(thumb instanceof HTMLElement) ||
      !(played instanceof HTMLElement) ||
      !(input instanceof HTMLInputElement)
    )
      throw new Error('Missing scrubber fixture')

    thumb.style.transition = 'none'
    played.style.transition = 'none'

    const wait = () =>
      new Promise<void>((resolve) =>
        requestAnimationFrame(() => requestAnimationFrame(() => resolve())),
      )

    const positions = [0, 0.314, 0.5, 1]
    const results = []

    for (const position of positions) {
      scrubber.style.setProperty('--position', String(position))
      await wait()
      const scrubberRect = scrubber.getBoundingClientRect()
      const surfaceRect = surface.getBoundingClientRect()
      const railRect = rail.getBoundingClientRect()
      const thumbRect = thumb.getBoundingClientRect()
      const playedRect = played.getBoundingClientRect()

      results.push({
        position,
        clientWidth: document.documentElement.clientWidth,
        scrollWidth: document.documentElement.scrollWidth,
        surfaceHeight: surfaceRect.height,
        surfaceTouch: getComputedStyle(surface).touchAction,
        thumbCenter: thumbRect.left + thumbRect.width / 2,
        expected: railRect.left + position * railRect.width,
        thumbLeft: thumbRect.left,
        thumbRight: thumbRect.right,
        playedWidth: playedRect.width,
        railWidth: railRect.width,
        overflow: getComputedStyle(scrubber).overflow,
        railOverflow: getComputedStyle(surface).overflow,
        scrubberRight: scrubberRect.right,
      })
    }

    input.focus()

    return results
  })

  for (const result of observations) {
    expect(result.scrollWidth).toBeLessThanOrEqual(result.clientWidth)
    expect(result.surfaceHeight).toBeGreaterThanOrEqual(44)
    expect(result.surfaceTouch).toBe('pan-y')
    expect(result.thumbCenter).toBeCloseTo(result.expected, 0)
    expect(result.thumbLeft).toBeGreaterThanOrEqual(0)
    expect(result.thumbRight).toBeLessThanOrEqual(390)
    expect(result.playedWidth).toBeCloseTo(result.railWidth * result.position, 0)
    expect(result.overflow).not.toBe('hidden')
    expect(result.railOverflow).not.toBe('hidden')
    expect(result.scrubberRight).toBeLessThanOrEqual(390)
  }
})
