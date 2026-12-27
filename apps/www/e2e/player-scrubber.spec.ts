import { expect, test, type Page } from '@playwright/test'

const openPausedPlayer = async (page: Page) => {
  await page.goto('/mixes')
  await page
    .getByRole('article')
    .filter({ hasText: 'Local Frequencies' })
    .getByRole('button', { name: 'Play', exact: true })
    .click()
  const player = page.getByRole('dialog', { name: 'Now playing', exact: true })
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  await player.getByRole('button', { name: 'Pause', exact: true }).click()
  await expect(player.getByRole('button', { name: 'Play', exact: true })).toBeVisible()
  const panel = player.locator('.native-player-panel')
  await expect(panel).not.toHaveAttribute('data-starting-style')
  await expect
    .poll(() =>
      panel.evaluate((panel) =>
        panel.getAnimations().some((animation) => animation.playState === 'running'),
      ),
    )
    .toBe(false)

  return { player, panel }
}

test('closing during a held preview cancels the mounted gesture before the leave animation ends', async ({
  page,
}) => {
  await openPausedPlayer(page)
  const scrubber = page.locator('.player-touch-scrubber')
  const slider = scrubber.getByRole('slider')
  await slider.focus()
  await page.keyboard.press('Home')
  await expect(slider).toHaveValue('0')
  const bounds = await scrubber.locator('.player-touch-surface').boundingBox()

  if (!bounds) throw new Error('Expected a mobile scrubber')
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 22)
  await page.mouse.down()
  await expect(slider).toHaveValue('15')
  await page.keyboard.press('Escape')
  await page.mouse.move(bounds.x + bounds.width * 0.75, bounds.y + 22)
  await page.mouse.up()
  await expect(page.getByRole('dialog', { name: 'Now playing', exact: true })).toBeHidden()
  await page.getByRole('button', { name: 'Now playing', exact: true }).click()
  await expect(slider).toHaveValue('0')
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await expect(scrubber.locator('.player-touch-preview')).toHaveCount(0)
})

test('the flat touch rail seeks, drags outside bounds and settles without moving the sheet', async ({
  page,
}, testInfo) => {
  await openPausedPlayer(page)
  const scrubber = page.locator('.player-touch-scrubber')
  const surface = scrubber.locator('.player-touch-surface')
  const slider = scrubber.getByRole('slider', { name: 'Playback position' })
  await expect(slider).toBeEnabled()
  await expect(slider).toHaveAttribute('max', '30')
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Expected a mobile scrubber')
  expect(bounds.height).toBeGreaterThanOrEqual(44)
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(bounds.x + bounds.width / 2, y)
  await page.mouse.down()
  await expect.poll(() => slider.inputValue()).toBe('15')
  await expect(scrubber).toHaveAttribute('data-pressed', '')
  await expect(scrubber.locator('.player-touch-preview')).toBeVisible()
  await expect(page.locator('.native-player-panel')).not.toHaveAttribute('data-dragging')
  await page.screenshot({ path: testInfo.outputPath('flat-seek-pressed.png') })
  await testInfo.attach('Flat seek pressed', {
    path: testInfo.outputPath('flat-seek-pressed.png'),
    contentType: 'image/png',
  })
  await page.mouse.move(bounds.x + bounds.width * 0.75, y, { steps: 8 })
  await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(22.5, 1)
  await page.mouse.move(bounds.x - 30, y, { steps: 8 })
  await expect.poll(() => slider.inputValue()).toBe('0')
  await page.mouse.move(bounds.x + bounds.width + 30, y, { steps: 8 })
  await expect.poll(() => slider.inputValue()).toBe('30')
  await page.mouse.move(bounds.x + bounds.width / 2, y, { steps: 8 })
  await page.mouse.up()
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await expect(scrubber.locator('.player-touch-preview')).toHaveCount(0)
  await expect.poll(() => slider.inputValue()).toBe('15')
  await page.screenshot({ path: testInfo.outputPath('flat-seek-resting.png') })
  await testInfo.attach('Flat seek resting', {
    path: testInfo.outputPath('flat-seek-resting.png'),
    contentType: 'image/png',
  })
  await page
    .getByRole('dialog', { name: 'Now playing', exact: true })
    .getByRole('button', { name: 'Play', exact: true })
    .click()
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(15.5)
  expect(Number(await slider.inputValue())).toBeLessThan(20)
})

test('keyboard seeking, reduced motion and desktop presentation are preserved', async ({
  page,
}) => {
  await openPausedPlayer(page)
  const scrubber = page.locator('.player-touch-scrubber')
  const slider = scrubber.getByRole('slider', { name: 'Playback position' })
  await expect(slider).toHaveJSProperty('step', '0.1')
  await slider.focus()
  await page.keyboard.press('Home')
  await expect(slider).toHaveValue('0')
  await page.keyboard.press('ArrowRight')
  await expect(slider).toHaveValue('0.1')
  await page.keyboard.press('End')
  await expect(slider).toHaveValue('30')
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await expect
    .poll(() =>
      scrubber
        .locator('.player-touch-thumb')
        .evaluate((el) => getComputedStyle(el).transitionDuration),
    )
    .toBe('0s')
  await page.setViewportSize({ width: 1024, height: 900 })
  await expect(scrubber).toBeHidden()
  const desktop = page.getByRole('slider', { name: 'Playback position' })
  await expect(desktop).toBeVisible()
  await expect(desktop).toHaveJSProperty('step', '0.1')
  await desktop.focus()
  await page.keyboard.press('Home')
  await expect(desktop).toHaveValue('0')
  await page.keyboard.press('ArrowRight')
  await expect(desktop).toHaveValue('0.1')
})

test('touch drags seek without dismissing the sheet and cancellation releases feedback', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Native touch dispatch uses Chromium CDP')
  await openPausedPlayer(page)
  const scrubber = page.locator('.player-touch-scrubber')
  const slider = scrubber.locator('.player-touch-input')
  const bounds = await slider.boundingBox()

  if (!bounds) throw new Error('Expected a mobile scrubber')
  const session = await page.context().newCDPSession(page)
  const y = bounds.y + bounds.height / 2
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ id: 1, x: bounds.x + bounds.width * 0.25, y }],
  })

  for (const ratio of [0.35, 0.5, 0.65, 0.75]) {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ id: 1, x: bounds.x + bounds.width * ratio, y }],
    })
  }

  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(22)
  await expect(scrubber).toHaveAttribute('data-pressed', '')
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await expect.poll(async () => Number(await slider.inputValue())).toBeLessThan(1)
  await expect(page.getByRole('dialog', { name: 'Now playing', exact: true })).toBeVisible()
  await expect(page.locator('.native-player-panel')).not.toHaveAttribute('data-dragging')
  await slider.focus()
  await page.keyboard.press('Home')
  await expect(slider).toHaveValue('0')
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ id: 1, x: bounds.x + 1, y }],
  })
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchMove',
    touchPoints: [{ id: 1, x: bounds.x + bounds.width * 0.5, y }],
  })
  await expect(slider).toHaveValue('15')
  await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
  await expect(slider).toHaveValue('15')
  await page
    .getByRole('dialog', { name: 'Now playing', exact: true })
    .getByRole('button', { name: 'Play', exact: true })
    .click()
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(15.5)
  expect(Number(await slider.inputValue())).toBeLessThan(20)
  await session.detach()
})

test('seeking is unavailable until the audio duration is known', async ({ page }) => {
  await page.route('**/api/e2e-audio.wav', (route) => route.abort())
  await page.goto('/mixes')
  await page
    .getByRole('article')
    .filter({ hasText: 'Local Frequencies' })
    .getByRole('button', { name: 'Play', exact: true })
    .click()
  const slider = page.locator('.player-touch-input')
  await expect(slider).toBeVisible()
  await expect(slider).toBeDisabled()
  await expect(slider).toHaveValue('0')
  await expect(slider).toHaveAttribute('max', '0')
})

test('the flat rail is visible before pressing and drags without jumping', async ({
  page,
}, testInfo) => {
  await openPausedPlayer(page)
  const scrubber = page.locator('.player-touch-scrubber')
  const surface = scrubber.locator('.player-touch-surface')
  const slider = scrubber.getByRole('slider')
  await slider.focus()
  await page.keyboard.press('Home')
  await expect(slider).toHaveValue('0')
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await slider.blur()
  await page.screenshot({ path: testInfo.outputPath('flat-seek-initial.png') })
  await testInfo.attach('Flat seek before any press', {
    path: testInfo.outputPath('flat-seek-initial.png'),
    contentType: 'image/png',
  })
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Expected the flat touch target')
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(bounds.x + 1, y)
  await page.mouse.down()
  await expect(scrubber).toHaveAttribute('data-pressed', '')
  await expect(slider).toHaveValue('0')
  await page.mouse.move(bounds.x + bounds.width * 0.5, y, { steps: 10 })
  await expect(slider).toHaveValue('15')
  await page.mouse.up()
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await expect(slider).toHaveValue('15')
  await slider.focus()
  await page.keyboard.press('End')
  await expect(slider).toHaveValue('30')
})
