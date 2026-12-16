import { expect, test, type Page } from '@playwright/test'

import { expectNativeReady } from './fixtures/native-ready'

const ready = async (page: Page, slug: string) => {
  await expectNativeReady(page)
  await expect(page.locator('[data-tweet-swipe]')).toHaveAttribute('data-tweet-swipe', slug)
  await expect(page.locator('[data-tweet-swipe]')).toHaveAttribute('data-swipe-ready', 'true')
  await expect(page.locator('[data-tweet-motion]')).not.toHaveAttribute('data-swipe-phase', /.+/)
}

const drag = (
  page: Page,
  phase: 'start' | 'move' | 'end' | 'cancel',
  x: number,
  time: number,
  y = 250,
) =>
  page.evaluate(
    ({ phase, x, time, y }) => {
      const target = document.querySelector('article')

      if (!target) throw new Error('Missing article')
      const touch = { identifier: 7, target, clientX: x, clientY: y }

      const event = new Event(
        { start: 'touchstart', move: 'touchmove', end: 'touchend', cancel: 'touchcancel' }[phase],
        { bubbles: true, cancelable: true },
      )

      Object.defineProperties(event, {
        touches: { value: phase === 'end' || phase === 'cancel' ? [] : [touch] },
        changedTouches: { value: [touch] },
        timeStamp: { value: time },
      })
      target.dispatchEvent(event)

      return event.defaultPrevented
    },
    { phase, x, time, y },
  )

test('a horizontal drag yields scrolling after a vertical deviation', async ({ page }) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 0)
  expect(await drag(page, 'move', 200, 100)).toBe(true)
  expect(await drag(page, 'move', 220, 200, 300)).toBe(false)
  await drag(page, 'end', 270, 300, 300)
  await ready(page, 'e2e-archive-one')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
})

test('a failed swipe request restores the current post and allows another swipe', async ({
  page,
}) => {
  let failures = 0
  await page.route('**/tweet/e2e-archive-two**', (route) => {
    failures++

    return route.abort('failed')
  })
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  const prefetchFailures = failures
  await drag(page, 'start', 150, 0)
  await drag(page, 'move', 190, 40)
  await drag(page, 'end', 190, 50)
  await expect.poll(() => failures).toBeGreaterThan(prefetchFailures)
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
  await ready(page, 'e2e-archive-one')
  await expect(page.locator('[data-tweet-motion]')).toHaveCSS('transform', 'none')
  await page.unroute('**/tweet/e2e-archive-two**')
  await drag(page, 'start', 150, 1000)
  await drag(page, 'move', 190, 1040)
  await drag(page, 'end', 190, 1050)
  await ready(page, 'e2e-archive-two')
})

test('tweet follows the finger and springs back below the slow-drag threshold', async ({
  page,
}) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 0)
  await drag(page, 'move', 190, 300)
  const motion = page.locator('[data-tweet-motion]')
  await expect(motion).toHaveCSS('transform', 'matrix(1, 0, 0, 1, 40, 0)')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
  await drag(page, 'end', 190, 400)
  await expect(motion).toHaveAttribute('data-swipe-phase', 'returning')
  await expect(motion).not.toHaveAttribute('data-swipe-phase', /.+/)
  await expect(motion).toHaveCSS('transform', 'none')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
})

test('a slow swipe keeps the outgoing post visible until the public screen arrives', async ({
  page,
}) => {
  let release = () => {}

  let requested = () => {}

  const waiting = new Promise<void>((resolve) => {
    release = resolve
  })

  const started = new Promise<void>((resolve) => {
    requested = resolve
  })

  let navigating = false
  await page.route('**/api/content/posts/micro/e2e-archive-two/screen?part=main', async (route) => {
    await waiting
    await route.continue()
  })
  await page.route('**/tweet/e2e-archive-two**', async (route) => {
    if (!navigating) return route.abort()
    requested()
    await waiting
    await route.continue()
  })
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  navigating = true
  await drag(page, 'start', 150, 0)

  for (let step = 1; step <= 12; step++) {
    await drag(page, 'move', 150 + step * 10, step * 120)
    await expect(page.locator('[data-tweet-motion]')).toHaveCSS(
      'transform',
      `matrix(1, 0, 0, 1, ${step === 1 ? 0 : step * 10}, 0)`,
    )
  }

  await drag(page, 'end', 270, 1500)
  await started

  try {
    const motion = page.locator('[data-reader-preview="e2e-archive-one"]')
    await expect(motion).toBeVisible()
    await expect(motion).toHaveCSS('opacity', '1')
    await expect
      .poll(async () => Math.abs((await motion.boundingBox())?.x ?? Infinity))
      .toBeLessThan(80)
    await expect(motion).toHaveCSS('opacity', '1')
    await expect(page.getByRole('navigation', { name: 'Tweet reader', exact: true })).toBeVisible()
  } finally {
    release()
  }

  await ready(page, 'e2e-archive-two')
})

test('short fast flick commits with exit and entrance motion', async ({ page }) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 0)
  await drag(page, 'move', 190, 40)
  await drag(page, 'end', 190, 50)
  await expect(page.locator('[data-tweet-motion]')).toHaveAttribute('data-swipe-phase', 'exiting')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-two$/)
  await ready(page, 'e2e-archive-two')
  await expect(page.locator('[data-tweet-motion]')).toHaveCSS('transform', 'none')
})

test('holding a short flick or reversing a long drag cancels the commit', async ({ page }) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 0)
  await drag(page, 'move', 190, 40)
  await drag(page, 'end', 190, 400)
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 100, 1000)
  await drag(page, 'move', 260, 1300)
  await drag(page, 'move', 210, 1350)
  await drag(page, 'end', 210, 1360)
  await ready(page, 'e2e-archive-one')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
})

test('opening the month panel during the exit cancels delayed swipe navigation', async ({
  page,
}) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 0)
  await drag(page, 'move', 190, 40)
  await drag(page, 'end', 190, 50)
  await page.locator('summary[aria-label="Visit a month"]').evaluate((element) => {
    if (element instanceof HTMLElement) element.click()
  })
  await ready(page, 'e2e-archive-one')
  await expect(
    page
      .locator('details[data-tweet-dock]')
      .filter({ has: page.locator('summary[aria-label="Visit a month"]') }),
  ).toHaveAttribute('open', '')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
})

test('cancelled gestures and unavailable neighbours rebound without navigating', async ({
  page,
}) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 190, 0)
  await drag(page, 'move', 90, 300)
  await expect(page.locator('[data-tweet-motion]')).toHaveCSS(
    'transform',
    'matrix(1, 0, 0, 1, -18, 0)',
  )
  await drag(page, 'end', 90, 400)
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 1000)
  await drag(page, 'move', 270, 1100)
  await drag(page, 'cancel', 270, 1150)
  await ready(page, 'e2e-archive-one')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
})

test('adding a second finger immediately releases a dragged tweet', async ({ page }) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 0)
  await drag(page, 'move', 210, 300)
  await page.locator('article').evaluate((target) => {
    const event = new Event('touchstart', { bubbles: true })
    Object.defineProperty(event, 'touches', { value: [{ identifier: 7 }, { identifier: 8 }] })
    target.dispatchEvent(event)
  })
  await expect(page.locator('[data-tweet-motion]')).toHaveAttribute('data-swipe-phase', 'returning')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'end', 210, 400)
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
})

test('reduced motion preserves thresholds and navigation without spatial animation', async ({
  page,
}) => {
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await drag(page, 'start', 150, 0)
  await drag(page, 'move', 190, 40)
  await expect(page.locator('[data-tweet-motion]')).toHaveCSS(
    'transform',
    'matrix(1, 0, 0, 1, 0, 0)',
  )
  await drag(page, 'end', 190, 50)
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-two$/)
  await ready(page, 'e2e-archive-two')
})

const touchSwipe = (page: Page, selector: string, dx: number, dy = 0, originX = 150) =>
  page.evaluate(
    ({ selector, dx, dy, originX }) => {
      const target = document.querySelector(selector)

      if (!target) throw new Error('Missing gesture target')

      const y = target.getBoundingClientRect().top + 10
      const touch = (x: number, y: number) => ({ identifier: 1, target, clientX: x, clientY: y })
      const first = touch(originX, y)
      const last = touch(originX + dx, y + dy)

      for (const [name, touches, changedTouches] of [
        ['touchstart', [first], [first]],
        ['touchmove', [last], [last]],
        ['touchend', [], [last]],
      ] as const) {
        const event = new Event(name, { bubbles: true, cancelable: true })
        Object.defineProperties(event, {
          touches: { value: touches },
          changedTouches: { value: changedTouches },
        })
        target.dispatchEvent(event)
      }
    },
    { selector, dx, dy, originX },
  )

test('touch adapter browses newer and older while preserving keyboard and visible alternatives', async ({
  page,
}) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  await touchSwipe(page, 'article', 100)
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-two$/)
  await ready(page, 'e2e-archive-two')
  await touchSwipe(page, 'article', -100)
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
  await ready(page, 'e2e-archive-one')
  await page.keyboard.press('ArrowLeft')
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-two$/)
  await expect(page.getByRole('link', { name: 'Next tweet', exact: true })).toBeVisible()
  await page.getByRole('link', { name: 'Next tweet', exact: true }).click()
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
})

for (const shortcut of ['ArrowUp', 'k']) {
  test(`${shortcut} opens latest and keeps the original return point`, async ({ page }) => {
    await page.goto('/tweet/e2e-archive-one')
    await ready(page, 'e2e-archive-one')
    const month = page.locator('summary[aria-label="Visit a month"]')
    await month.click()
    await page.getByRole('combobox', { name: 'Choose a month' }).focus()
    await page.keyboard.press(shortcut)
    await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
    await page.keyboard.press('Escape')
    await page.locator('[data-reader-article]:visible').click()
    await page.keyboard.press(shortcut)
    await expect(page).toHaveURL(/\/tweet\/(?!latest|e2e-archive-one)[^?]+$/)
    await expectNativeReady(page)
    const latest = new URL(page.url()).pathname
    const back = page.getByRole('link', { name: 'Back to where I was', exact: true })
    await expect(back).toHaveAttribute('href', '/tweet/e2e-archive-one')
    await page.getByRole('link', { name: 'Next tweet', exact: true }).click()
    await expect(page).not.toHaveURL(latest)
    await ready(page, new URL(page.url()).pathname.slice('/tweet/'.length))
    await page.locator('[data-reader-article]:visible').click()
    await page.keyboard.press(shortcut)
    await expect(page).toHaveURL(latest)
    await expect(back).toHaveAttribute('href', '/tweet/e2e-archive-one')
    await back.click()
    await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
  })
}

test('links, vertical gestures, edge gestures, and an open month panel never trigger tweet navigation', async ({
  page,
}) => {
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  const path = page.url()
  await touchSwipe(page, 'article a', 100)
  await expect(page).toHaveURL(path)
  await touchSwipe(page, 'article', 100, 120)
  await expect(page).toHaveURL(path)
  await touchSwipe(page, 'article', 100, 0, 16)
  await expect(page).toHaveURL(path)
  await page.locator('summary[aria-label="Visit a month"]').click()
  await touchSwipe(page, 'article', 100)
  await expect(page).toHaveURL(path)
})

test('trusted Chromium touch input navigates in both directions', async ({
  page,
  context,
  browserName,
}) => {
  test.skip(
    browserName !== 'chromium',
    'Trusted touch dispatch uses Chromium CDP; the DOM adapter checks also run in WebKit.',
  )
  await page.goto('/tweet/e2e-archive-one')
  await ready(page, 'e2e-archive-one')
  const cdp = await context.newCDPSession(page)

  const swipe = async (from: number, to: number) => {
    const bounds = await page.locator('article .prose').boundingBox()

    if (!bounds) throw new Error('Missing article bounds')

    const y = bounds.y + bounds.height / 2
    await cdp.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: from, y }],
    })

    for (const fraction of [0.25, 0.5, 0.75, 1])
      await cdp.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [{ x: from + (to - from) * fraction, y }],
      })

    await expect(page.locator('[data-tweet-motion]')).toHaveCSS(
      'transform',
      `matrix(1, 0, 0, 1, ${to - from}, 0)`,
    )
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  }

  await swipe(100, 240)
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-two$/)
  await ready(page, 'e2e-archive-two')
  await swipe(240, 100)
  await expect(page).toHaveURL(/\/tweet\/e2e-archive-one$/)
  await cdp.detach()
})

for (const viewport of [
  { width: 390, height: 844 },
  { width: 768, height: 1024 },
  { width: 1280, height: 800 },
]) {
  test(`reader controls follow shared geometry at ${viewport.width}px without fixed reader chrome`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await page.goto('/tweet/e2e-archive-one')
    await ready(page, 'e2e-archive-one')
    const options = page.locator('summary[aria-label="Visit a month"]')
    const panel = options.locator('..').locator('.reader-panel')
    await expect(options).toHaveCSS('border-width', '0px')
    await expect(options).toHaveCSS('height', '44px')
    await expect(page.locator('.tweet-reader-navigation')).toHaveCSS('position', 'relative')
    const controls = page.locator('.tweet-reader-navigation [aria-description]')
    await expect(controls).toHaveCount(7)
    const boxes = await controls.evaluateAll((elements) =>
      elements
        .map((element) => {
          const { left, right, top, bottom } = element.getBoundingClientRect()
          return { left, right, top, bottom }
        })
        .sort((a, b) => a.left - b.left),
    )
    expect(Math.max(...boxes.map((box) => box.top))).toBeLessThan(
      Math.min(...boxes.map((box) => box.bottom)),
    )
    for (let index = 1; index < boxes.length; index++)
      expect(boxes[index - 1].right).toBeLessThanOrEqual(boxes[index].left)
    const rail = await page.locator('.tweet-reader-rail:visible').boundingBox()
    const article = await page.locator('[data-reader-article]:visible').boundingBox()
    if (!rail || !article) throw new Error('Missing reader geometry')
    if (viewport.width >= 1024) {
      expect(rail.x + rail.width).toBeLessThan(article.x)
      expect(rail.y).toBe(article.y)
    } else expect(rail.y + rail.height).toBeLessThan(article.y)
    await options.click()
    await expect(panel).toBeVisible()
    const button = page.getByRole('link', { name: 'Previous tweet', exact: true })
    await expect(button).toHaveCSS('border-width', '0px')
    await expect(button).toHaveCSS('font-size', '14px')
    await expect(page.getByRole('navigation', { name: 'Tweets per month' })).toHaveCount(0)
    const month = page.getByRole('combobox', { name: 'Choose a month' })
    const target = await month.boundingBox()
    expect(target?.height).toBeGreaterThanOrEqual(44)
    expect(target?.width).toBeGreaterThanOrEqual(44)
    const bounds = await panel.boundingBox()

    if (!bounds) throw new Error('Missing reading options bounds')

    expect(bounds.x).toBeGreaterThanOrEqual(0)
    expect(bounds.x).toBeGreaterThanOrEqual(rail.x)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(rail.x + rail.width)
    expect(bounds.x + bounds.width).toBeLessThanOrEqual(viewport.width)
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(
      viewport.width,
    )
    await page.keyboard.press('Escape')
    await expect(options).toBeFocused()
    await expect(panel).toBeHidden()
    await options.click()
    await page.locator('.tweet-reader-day:visible').click()
    await expect(panel).toBeHidden()
    expect(await page.locator('[data-reader-article]:visible').boundingBox()).toEqual(article)
    await options.click()
    const reset = page.locator('summary[aria-label="Reset reading history"]')
    await reset.click()
    await expect(panel).toBeHidden()
    await expect(reset.locator('..').locator('.reader-panel')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(reset).toBeFocused()
    await expect(reset.locator('..').locator('.reader-panel')).toBeHidden()
  })
}

for (const theme of ['light', 'dark']) {
  test(`manual ${theme} theme keeps tweet prose at the semantic foreground color`, async ({
    page,
  }) => {
    await page.emulateMedia({ colorScheme: 'light' })
    await page.addInitScript((theme) => localStorage.setItem('vite-ui-theme', theme), theme)
    await page.goto('/tweet/e2e-archive-one')
    await ready(page, 'e2e-archive-one')
    await expect(page.locator('html')).toHaveAttribute('data-theme', theme)

    const foreground = await page
      .locator('[data-tweet-swipe]')
      .evaluate((element) => getComputedStyle(element).color)

    await expect(page.locator('article .prose')).toHaveCSS('color', foreground)
    await expect(page.locator('article .prose p')).toHaveCSS('color', foreground)
  })
}
