import { expect, test, type Page } from '@playwright/test'

test.use({ viewport: { width: 390, height: 844 } })

const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))

const longAudio = () => {
  const sampleRate = 8000
  const samples = sampleRate * 7200
  const audio = Buffer.alloc(44 + samples, 128)
  audio.write('RIFF', 0)
  audio.writeUInt32LE(36 + samples, 4)
  audio.write('WAVEfmt ', 8)
  audio.writeUInt32LE(16, 16)
  audio.writeUInt16LE(1, 20)
  audio.writeUInt16LE(1, 22)
  audio.writeUInt32LE(sampleRate, 24)
  audio.writeUInt32LE(sampleRate, 28)
  audio.writeUInt16LE(1, 32)
  audio.writeUInt16LE(8, 34)
  audio.write('data', 36)
  audio.writeUInt32LE(samples, 40)

  return audio
}

const openLongMix = async (page: Page) => {
  const audio = longAudio()
  await page.route('**/api/e2e-audio.wav', async (route) => {
    const range = /^bytes=(\d+)-(\d*)$/.exec(route.request().headers().range ?? '')
    const start = Number(range?.[1] ?? 0)
    const end = Math.min(Number(range?.[2] || audio.length - 1), audio.length - 1)

    const headers = {
      'content-type': 'audio/wav',
      'accept-ranges': 'bytes',
      'access-control-allow-origin': new URL(page.url()).origin,
      'access-control-allow-credentials': 'true',
    }

    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start > end || start < 0) {
      await route.fulfill({ status: 416, headers, body: '' })

      return
    }

    await route.fulfill({
      status: range ? 206 : 200,
      headers: range
        ? { ...headers, 'content-range': `bytes ${start}-${end}/${audio.length}` }
        : headers,
      body: audio.subarray(start, end + 1),
    })
  })
  await page.goto('/mixes')
  await page
    .getByRole('article')
    .filter({ hasText: 'Local Frequencies' })
    .getByRole('button', { name: 'Play', exact: true })
    .click()
  const player = page.getByRole('dialog', { name: 'Now playing', exact: true })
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
  const slider = page.locator('.player-touch-input')
  await expect(slider).toHaveAttribute('max', '7200')

  return {
    player,
    slider,
    scrubber: page.locator('.player-touch-scrubber'),
    surface: page.locator('.player-touch-surface'),
    bubble: page.locator('.player-touch-preview'),
  }
}

test('dragging previews an accurate time over the total and commits once on release', async ({
  page,
}, testInfo) => {
  const { player, slider, scrubber, surface, bubble } = await openLongMix(page)
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Expected the flat touch rail')
  const x = bounds.x + bounds.width / 2
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(x, y)
  await page.mouse.down()
  await expect(bubble).toBeVisible()
  await expect(bubble.locator('.player-touch-preview-time')).toHaveText('1:00:00')
  await expect(bubble.locator('.player-touch-preview-total')).toHaveText(' / 2:00:00')
  await expect(slider).toHaveValue('3600')
  const initialBubble = await bubble.boundingBox()

  if (!initialBubble) throw new Error('Expected the preview bubble')
  await page.mouse.move(x + bounds.width * 0.1, y, { steps: 8 })
  await expect.poll(async () => Number(await slider.inputValue())).toBeCloseTo(3600 + 7200 * 0.1, 0)
  await expect(bubble.locator('.player-touch-preview-time')).toHaveText('1:12:00')
  const movedBubble = await bubble.boundingBox()

  if (!movedBubble) throw new Error('Expected the moved preview bubble')
  expect(movedBubble.x).toBeGreaterThan(initialBubble.x)
  await page.screenshot({ path: testInfo.outputPath('flat-seek-hour-mix.png') })
  await testInfo.attach('Flat seek preview on a two-hour mix', {
    path: testInfo.outputPath('flat-seek-hour-mix.png'),
    contentType: 'image/png',
  })
  const committed = Number(await slider.inputValue())
  await page.mouse.up()
  await expect(bubble).toHaveCount(0)
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await expect(slider).toHaveValue(String(committed))
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect.poll(async () => Number(await slider.inputValue())).toBeGreaterThan(committed + 0.5)
  expect(Number(await slider.inputValue())).toBeLessThan(committed + 5)
})

test('movement keeps preview updates stable and release leaves no late bubble', async ({
  page,
}) => {
  const { scrubber, surface, slider } = await openLongMix(page)
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Expected the flat touch rail')
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(bounds.x + bounds.width * 0.5, y)
  await page.mouse.down()

  for (let step = 1; step <= 8; step++) {
    await page.mouse.move(bounds.x + bounds.width * 0.5 + step * 8, y)
    await expect
      .poll(async () => Number(await slider.inputValue()))
      .toBeCloseTo(3600 + (step * 8 * 7200) / bounds.width, 0)
  }

  await page.mouse.up()
  await nextFrame(page)
  await nextFrame(page)
  await expect(scrubber.locator('.player-touch-preview')).toHaveCount(0)
})

test('playback ticks do not overwrite a held drag preview', async ({ page }) => {
  const { player, surface, slider, bubble } = await openLongMix(page)
  await player.getByRole('button', { name: 'Play', exact: true }).click()
  await expect(player.getByRole('button', { name: 'Pause', exact: true })).toBeVisible()
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Expected the flat touch rail')
  const y = bounds.y + bounds.height / 2
  await page.mouse.move(bounds.x + bounds.width * 0.25, y)
  await page.mouse.down()
  await expect(slider).toHaveValue('1800')
  await expect(bubble).toBeVisible()
  await page.waitForTimeout(1100)
  await expect(slider).toHaveValue('1800')
  await expect(bubble.locator('.player-touch-preview-time')).toHaveText('0:30:00')
  await page.mouse.up()
})

test('touch cancellation rolls back preview without a late hold callback', async ({
  page,
  browserName,
}) => {
  test.skip(browserName !== 'chromium', 'Native touch dispatch uses Chromium CDP')
  const { scrubber, surface, slider, bubble } = await openLongMix(page)
  await slider.focus()
  await page.keyboard.press('Home')
  await expect(slider).toHaveValue('0')
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Expected the flat touch rail')
  const session = await page.context().newCDPSession(page)
  await session.send('Input.dispatchTouchEvent', {
    type: 'touchStart',
    touchPoints: [{ id: 1, x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 }],
  })
  await expect(slider).toHaveValue('3600')
  await expect(bubble).toBeVisible()
  await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
  await expect(slider).toHaveValue('0')
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await nextFrame(page)
  await nextFrame(page)
  await expect(bubble).toHaveCount(0)
  await session.detach()
})

test('hour-aware preview stays above the finger and inside a narrow viewport at both ends', async ({
  page,
}, testInfo) => {
  await page.setViewportSize({ width: 320, height: 844 })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const { slider, scrubber, surface, bubble } = await openLongMix(page)

  for (const endpoint of [
    { key: 'Home', ratio: 0, time: '0:00:00' },
    { key: 'End', ratio: 1, time: '2:00:00' },
  ]) {
    await slider.focus()
    await page.keyboard.press(endpoint.key)
    await expect(slider).toHaveAttribute('aria-valuetext', `${endpoint.time} of 2:00:00`)
    const bounds = await surface.boundingBox()

    if (!bounds) throw new Error('Expected the flat touch rail')

    const y = bounds.y + bounds.height / 2

    const x =
      endpoint.ratio === 1
        ? bounds.x + bounds.width - 0.01
        : bounds.x + bounds.width * endpoint.ratio

    await page.mouse.move(x, y)
    await page.mouse.down()
    await expect(bubble.locator('.player-touch-preview-time')).toHaveText(endpoint.time)
    const bubbleBounds = await bubble.boundingBox()

    if (!bubbleBounds) throw new Error('Expected the preview bubble')
    expect(bubbleBounds.x).toBeGreaterThanOrEqual(0)
    expect(bubbleBounds.x + bubbleBounds.width).toBeLessThanOrEqual(320)
    expect(bubbleBounds.y + bubbleBounds.height).toBeLessThanOrEqual(y - 20)
    await expect
      .poll(() =>
        scrubber
          .locator('.player-touch-thumb')
          .evaluate((el) => getComputedStyle(el).transitionDuration),
      )
      .toBe('0s')
    await page.screenshot({ path: testInfo.outputPath(`preview-${endpoint.key}-320px.png`) })
    await testInfo.attach(`Preview at ${endpoint.time}`, {
      path: testInfo.outputPath(`preview-${endpoint.key}-320px.png`),
      contentType: 'image/png',
    })
    await page.mouse.up()
  }

  await page.setViewportSize({ width: 1280, height: 800 })
  await expect(scrubber).toBeHidden()
  await expect(page.getByRole('slider', { name: 'Playback position' })).toBeVisible()
})
