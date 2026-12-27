import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { promisify } from 'node:util'

import { expect, test, type CDPSession, type Locator, type Page } from '@playwright/test'
import { Schema } from 'effect'

const build = promisify(execFile)

const playerCss = readFileSync(
  fileURLToPath(new URL('../src/styles/player.css', import.meta.url)),
  'utf8',
)

type AudioResponseHeaders = {
  'content-type': string
  'accept-ranges': string
  'content-length': string
  'content-range'?: string
}

const Platform = Schema.Struct({
  audioTime: Schema.NullOr(Schema.Number),
  paused: Schema.NullOr(Schema.Boolean),
  loaded: Schema.Boolean,
  waiting: Schema.Boolean,
  seeks: Schema.Array(Schema.Number),
})

const Entry = Schema.Struct({
  kind: Schema.String,
  incomingPosition: Schema.optionalKey(Schema.Number),
  modelTime: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  inputValue: Schema.optionalKey(Schema.Number),
  seconds: Schema.optionalKey(Schema.Number),
  referenceSeconds: Schema.optionalKey(Schema.Number),
  audioTime: Schema.optionalKey(Schema.NullOr(Schema.Number)),
  scrubberTarget: Schema.optionalKey(Schema.Boolean),
})

const platform = async (page: Page) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Platform))(
    await page.locator('#platform').textContent(),
  )

const evidence = async (page: Page) =>
  Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Array(Entry)))(
    await page.locator('#evidence').textContent(),
  )

const action = async (page: Page, name: string) => {
  const button = page.getByRole('button', { name, exact: true })
  await button.click()
  await expect(button).toHaveAttribute('data-status', 'complete')
}

const nextFrame = (page: Page) =>
  page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())))

const surfaceBox = async (surface: Locator) => {
  await expect(surface).toBeVisible()
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Missing touch surface')

  return bounds
}

const wave = (duration: number) => {
  const samples = 8000 * duration
  const bytes = Buffer.alloc(44 + samples * 2)
  bytes.write('RIFF', 0)
  bytes.writeUInt32LE(bytes.length - 8, 4)
  bytes.write('WAVEfmt ', 8)
  bytes.writeUInt32LE(16, 16)
  bytes.writeUInt16LE(1, 20)
  bytes.writeUInt16LE(1, 22)
  bytes.writeUInt32LE(8000, 24)
  bytes.writeUInt32LE(16000, 28)
  bytes.writeUInt16LE(2, 32)
  bytes.writeUInt16LE(16, 34)
  bytes.write('data', 36)
  bytes.writeUInt32LE(samples * 2, 40)

  return bytes
}

const fixtureHtml = `<!doctype html>
<html>
  <head>
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <style>
      ${playerCss}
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
      body { margin: 0; background: var(--background); color: var(--foreground); }
      #controls { padding: 12px; }
      #app { width: 320px; margin: 16px; }
      #scroll-space { height: 1600px; }
      pre { display: none; }
    </style>
  </head>
  <body>
    <div id="controls"></div>
    <div id="app"></div>
    <div id="scroll-space"></div>
    <pre id="platform"></pre>
    <pre id="evidence"></pre>
  </body>
</html>`

type FixtureMode = 'fullscreen' | 'mix' | 'mix-inactive'

type FixtureOptions = {
  readonly mode?: FixtureMode
  readonly blockAudio?: boolean
}

const mountFixture = async (
  page: Page,
  info: { outputPath: (name: string) => string },
  duration: number,
  options?: FixtureOptions,
) => {
  const output = info.outputPath('home-touch.js')
  const entry = fileURLToPath(new URL('./player-home-touch/client.ts', import.meta.url))
  await build('bun', ['build', entry, '--target=browser', '--format=esm', `--outfile=${output}`])

  if (options?.blockAudio) {
    await page.route('**/audio.wav', (route) => route.abort())
  } else {
    const audio = wave(duration)
    await page.route('**/audio.wav', async (route) => {
      const request = route.request()
      const range = request.headers().range
      const match = range?.match(/^bytes=(\d+)-(\d*)$/)
      const start = range ? Number(match?.[1]) : 0
      const end = match?.[2] ? Math.min(Number(match[2]), audio.length - 1) : audio.length - 1

      if (!Number.isSafeInteger(start) || start < 0 || start > end || start >= audio.length) {
        await route.fulfill({
          status: 416,
          headers: { 'content-range': `bytes */${audio.length}` },
        })

        return
      }

      const headers: AudioResponseHeaders = {
        'content-type': 'audio/wav',
        'accept-ranges': 'bytes',
        'content-length': String(end - start + 1),
      }

      if (range) headers['content-range'] = `bytes ${start}-${end}/${audio.length}`

      await route.fulfill({
        status: range ? 206 : 200,
        headers,
        body: audio.subarray(start, end + 1),
      })
    })
  }

  await page.route(/^http:\/\/player-fixture\.test\/(?:\?.*)?$/, (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHtml }),
  )
  const mode = options?.mode && options.mode !== 'fullscreen' ? `?mode=${options.mode}` : ''
  await page.goto(`http://player-fixture.test/${mode}`)
  await page.addScriptTag({ path: output, type: 'module' })

  await action(page, 'Start fixture')

  if (!options?.blockAudio) {
    await expect.poll(async () => (await platform(page)).loaded).toBe(true)
    await action(page, 'Pause fixture')
    await expect.poll(async () => (await platform(page)).paused).toBe(true)
  }

  return {
    slider: page.locator('.player-touch-input'),
    surface: page.locator('.player-touch-surface'),
    scrubber: page.locator('.player-touch-scrubber'),
  }
}

const openScrubber = async (page: Page) => {
  await page.getByRole('button', { name: 'Open scrubber', exact: true }).click()
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(true)
}

const disposeFixture = async (page: Page) => {
  const dispose = page.getByRole('button', { name: 'Dispose fixture', exact: true })

  if (await dispose.count()) {
    await dispose.click()
    await expect(page.locator('#app')).toHaveAttribute('data-disposed', 'true')
  }
}

for (const scenario of [
  { duration: 30, move: 160, resolution: 'commit' },
  { duration: 30, move: 160, resolution: 'cancel' },
  { duration: 60, move: 80, resolution: 'commit' },
] satisfies ReadonlyArray<{ duration: number; move: number; resolution: 'commit' | 'cancel' }>) {
  test(`Home retains the exact 15-second reference across an old engine status: ${scenario.duration}s ${scenario.resolution}`, async ({
    page,
  }, info) => {
    const { slider } = await mountFixture(page, info, scenario.duration)
    let session: CDPSession | undefined
    let touchActive = false

    try {
      await action(page, 'Seed position')
      await expect.poll(async () => (await platform(page)).audioTime).toBe(0.75)
      await page.getByRole('button', { name: 'Open scrubber', exact: true }).click()
      await expect
        .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
        .toBe(true)
      await action(page, 'Arm Home gate')
      await slider.focus()
      await page.keyboard.press('Home')
      await expect(slider).toHaveValue('0')
      await expect.poll(async () => (await platform(page)).waiting).toBe(true)
      const marker = (await evidence(page)).length
      await action(page, 'Emit current status')
      await expect
        .poll(async () =>
          (await evidence(page))
            .slice(marker)
            .some((entry) => entry.kind === 'ChangedSnapshot' && entry.incomingPosition === 0.75),
        )
        .toBe(true)
      const bounds = await slider.boundingBox()

      if (!bounds) throw new Error('Missing real scrubber')
      session = await page.context().newCDPSession(page)
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchStart',
        touchPoints: [{ x: bounds.x + 1, y: bounds.y + bounds.height / 2 }],
      })
      touchActive = true
      await session.send('Input.dispatchTouchEvent', {
        type: 'touchMove',
        touchPoints: [
          {
            x: bounds.x + (scenario.move / 320) * bounds.width,
            y: bounds.y + bounds.height / 2,
          },
        ],
      })
      await expect(slider).toHaveValue('15')
      const observations = (await evidence(page)).slice(marker)
      expect(
        observations.find((entry) => entry.kind === 'pointerdown' && entry.scrubberTarget),
      ).toMatchObject({
        inputValue: 0,
        modelTime: 0,
        audioTime: 0.75,
      })
      expect(observations.findLast((entry) => entry.kind === 'PreviewedSeek')).toMatchObject({
        seconds: 15,
        referenceSeconds: 0,
      })
      expect((await platform(page)).audioTime).toBe(0.75)
      expect((await platform(page)).seeks.filter((seconds) => seconds === 15)).toHaveLength(0)
      await action(page, 'Release Home')
      await expect.poll(async () => (await platform(page)).audioTime).toBe(0)
      await expect
        .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'CompletedSeek'))
        .toBe(true)
      await expect(slider).toHaveValue('15')
      await session.send('Input.dispatchTouchEvent', {
        type: scenario.resolution === 'commit' ? 'touchEnd' : 'touchCancel',
        touchPoints: [],
      })
      touchActive = false
      const finalTime = scenario.resolution === 'commit' ? 15 : 0
      await expect(slider).toHaveValue(String(finalTime))
      await expect.poll(async () => (await platform(page)).audioTime).toBe(finalTime)
      expect((await platform(page)).seeks.filter((seconds) => seconds === 15)).toHaveLength(
        scenario.resolution === 'commit' ? 1 : 0,
      )
      expect((await platform(page)).paused).toBe(true)
    } finally {
      await info.attach('scalar-home-touch-order', {
        body: (await page.locator('#evidence').textContent()) ?? '[]',
        contentType: 'application/json',
      })

      if (session) {
        if (touchActive)
          await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
        await session.detach()
      }

      await action(page, 'Release Home')
      await disposeFixture(page)
    }
  })
}

test('flat mobile scrubber maps 0/25/50/100 percent linearly and commits exactly once per release', async ({
  page,
}, info) => {
  const { slider, surface, scrubber } = await mountFixture(page, info, 60)
  await openScrubber(page)
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Missing flat touch surface')
  expect(bounds.height).toBeGreaterThanOrEqual(44)
  await expect(surface).toHaveCSS('touch-action', 'pan-y')

  const before = await platform(page)
  expect(before.paused).toBe(true)
  expect(await surface.getAttribute('data-pressed')).toBeNull()

  for (const ratio of [0, 0.25, 0.5, 1]) {
    const expected = String(ratio * 60)
    const seeksBefore = (await platform(page)).seeks.length
    const x = bounds.x + (ratio === 1 ? bounds.width - 0.01 : bounds.width * ratio)
    await page.mouse.move(x, bounds.y + bounds.height / 2)
    await page.mouse.down()
    await expect(slider).toHaveValue(expected)
    await expect(scrubber).toHaveAttribute('data-pressed', '')
    await expect(page.locator('.player-touch-preview')).toBeVisible()
    expect((await platform(page)).seeks).toHaveLength(seeksBefore)
    await page.mouse.up()
    await expect(scrubber).not.toHaveAttribute('data-pressed', '')
    await expect.poll(async () => (await platform(page)).seeks.length).toBe(seeksBefore + 1)
    expect((await platform(page)).seeks.at(-1)).toBe(Number(expected))
    await expect.poll(async () => (await platform(page)).audioTime).toBe(Number(expected))
    expect((await platform(page)).paused).toBe(true)
  }

  await disposeFixture(page)
})

test('touch drag owns horizontal movement, vertical swipe scrolls without seeking, and cancel rolls back preview', async ({
  page,
  browserName,
}, info) => {
  test.skip(browserName !== 'chromium', 'Native touch dispatch uses Chromium CDP')
  const { slider, surface, scrubber } = await mountFixture(page, info, 60)
  await openScrubber(page)
  const bounds = await surface.boundingBox()

  if (!bounds) throw new Error('Missing flat touch surface')
  const session = await page.context().newCDPSession(page)
  const y = bounds.y + bounds.height / 2
  const initialValue = await slider.inputValue()
  let touchActive = false

  try {
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ x: bounds.x + bounds.width * 0.25, y }],
    })
    touchActive = true
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ x: bounds.x + bounds.width * 0.75, y }],
    })
    await expect(slider).toHaveValue('45')
    expect((await platform(page)).seeks).toHaveLength(0)
    await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    touchActive = false
    await expect(scrubber).not.toHaveAttribute('data-pressed', '')
    await expect(slider).toHaveValue(initialValue)
    expect((await platform(page)).seeks).toHaveLength(0)
    expect((await platform(page)).paused).toBe(true)

    const seeksBefore = (await platform(page)).seeks.length
    const x = bounds.x + bounds.width * 0.5
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchStart',
      touchPoints: [{ id: 1, x, y }],
    })
    touchActive = true
    await nextFrame(page)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ id: 1, x, y: y - 40 }],
    })
    await nextFrame(page)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ id: 1, x, y: y - 120 }],
    })
    await nextFrame(page)
    await session.send('Input.dispatchTouchEvent', {
      type: 'touchMove',
      touchPoints: [{ id: 1, x, y: y - 200 }],
    })
    await expect.poll(async () => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
    await session.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
    touchActive = false
    await expect(scrubber).not.toHaveAttribute('data-pressed', '')
    await expect(slider).toHaveValue(initialValue)
    expect((await platform(page)).seeks).toHaveLength(seeksBefore)
    expect((await platform(page)).paused).toBe(true)
  } finally {
    if (touchActive)
      await session.send('Input.dispatchTouchEvent', { type: 'touchCancel', touchPoints: [] })
    await session.detach()
    await disposeFixture(page)
  }
})

test('keyboard seeking stays ARIA-correct and the mix tracklist uses saved markers', async ({
  page,
}, info) => {
  const { slider } = await mountFixture(page, info, 30)
  await slider.focus()
  await expect(slider).toBeEnabled()
  await expect(slider).toHaveAttribute('aria-label', 'Playback position')
  await expect(slider).toHaveAttribute('aria-valuetext', /0:00 of 0:30/)
  await page.keyboard.press('Home')
  await expect(slider).toHaveValue('0')
  await page.keyboard.press('ArrowRight')
  await expect(slider).toHaveValue('0.1')
  await page.keyboard.press('End')
  await expect(slider).toHaveValue('30')
  await page.keyboard.press('Home')
  await expect(slider).toHaveValue('0')

  const rows = page.locator('.mix-tracklist .player-tracklist-row')
  await expect(rows).toHaveCount(4)
  await expect(rows.nth(0)).toHaveAttribute('data-active', '')
  await expect(rows.nth(0).locator('button')).toHaveAttribute('aria-current', 'true')
  await expect(rows.nth(2).locator('button')).toHaveCount(0)
  await expect(rows.nth(2)).not.toHaveAttribute('data-active', '')
  await rows.nth(1).locator('button').click()
  await expect.poll(async () => (await platform(page)).audioTime).toBeGreaterThanOrEqual(9.5)
  expect((await platform(page)).seeks).toContain(10)
  await expect(rows.nth(1)).toHaveAttribute('data-active', '')
  await expect(rows.nth(1).locator('button')).toHaveAttribute('aria-current', 'true')
  await expect(rows.nth(0)).not.toHaveAttribute('data-active', '')
  await action(page, 'Pause fixture')
  await disposeFixture(page)
})

test('drag geometry refreshes when the rail resizes before release', async ({ page }, info) => {
  const { slider, surface, scrubber } = await mountFixture(page, info, 60)
  await openScrubber(page)
  const bounds = await surfaceBox(surface)
  await page.mouse.move(bounds.x + bounds.width * 0.25, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await expect(slider).toHaveValue('15')

  await page.evaluate(() => {
    const app = document.getElementById('app')

    if (app) app.style.width = '200px'
  })

  const resized = await surfaceBox(surface)
  expect(resized.width).toBeLessThan(bounds.width)
  const seeksBefore = (await platform(page)).seeks.length
  await page.mouse.move(resized.x + resized.width * 0.75, resized.y + resized.height / 2)
  await expect(slider).toHaveValue('45')
  await page.mouse.up()
  await expect.poll(async () => (await platform(page)).seeks.length).toBe(seeksBefore + 1)
  expect((await platform(page)).seeks.at(-1)).toBe(45)
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await disposeFixture(page)
})

test('MixProgress on a closed mix page previews its readout and commits once on release', async ({
  page,
}, info) => {
  const { slider, surface, scrubber } = await mountFixture(page, info, 60, { mode: 'mix' })
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(true)
  const bounds = await surfaceBox(surface)
  const readout = page.locator('.mix-progress-readout')
  await expect(readout).toContainText('00:00')
  await page.mouse.move(bounds.x + bounds.width * 0.25, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await expect(slider).toHaveValue('15')
  await expect(scrubber).toHaveAttribute('data-pressed', '')
  await expect(page.locator('.mix-progress .player-touch-preview')).toBeVisible()
  await expect(readout).toContainText('00:15')
  await expect.poll(async () => (await platform(page)).seeks).toHaveLength(0)
  await page.mouse.move(bounds.x + bounds.width * 0.5, bounds.y + bounds.height / 2, { steps: 4 })
  await expect(slider).toHaveValue('30')
  await expect(readout).toContainText('00:30')
  await expect(page.locator('.player-touch-preview-time')).toHaveText('0:30')
  await expect.poll(async () => (await platform(page)).seeks).toHaveLength(0)
  await page.mouse.up()
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await expect(page.locator('.mix-progress .player-touch-preview')).toHaveCount(0)
  await expect.poll(async () => (await platform(page)).seeks.length).toBe(1)
  expect((await platform(page)).seeks).toEqual([30])
  await expect.poll(async () => (await platform(page)).audioTime).toBe(30)
  expect((await platform(page)).paused).toBe(true)
  await expect(readout).toContainText('00:30')
  await disposeFixture(page)
})

test('MixProgress mix tracklist rows seek their saved timestamp', async ({ page }, info) => {
  await mountFixture(page, info, 60, { mode: 'mix' })
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(true)
  const rows = page.locator('.mix-tracklist .player-tracklist-row')
  await expect(rows).toHaveCount(4)
  await rows.nth(1).locator('button').click()
  await expect.poll(async () => (await platform(page)).audioTime).toBeGreaterThanOrEqual(9.5)
  expect((await platform(page)).seeks).toContain(10)
  await expect(rows.nth(1)).toHaveAttribute('data-active', '')
  await action(page, 'Pause fixture')
  await disposeFixture(page)
})

test('MixProgress disables seeking when duration is unknown', async ({ page }, info) => {
  const { slider, surface, scrubber } = await mountFixture(page, info, 60, {
    mode: 'mix',
    blockAudio: true,
  })

  await expect(page.locator('.mix-progress-readout')).toContainText('Opening')
  await expect(slider).toBeDisabled()
  await expect(slider).toHaveAttribute('max', '0')
  await expect(scrubber).toHaveAttribute('data-disabled', 'true')
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(false)
  const bounds = await surfaceBox(surface)
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width, bounds.y + bounds.height / 2)
  await page.mouse.up()
  expect((await platform(page)).seeks).toHaveLength(0)
  await expect(page.locator('.mix-progress .player-touch-preview')).toHaveCount(0)
  await disposeFixture(page)
})

test('MixProgress disables seeking for a noncurrent track', async ({ page }, info) => {
  const { slider, surface, scrubber } = await mountFixture(page, info, 60, {
    mode: 'mix-inactive',
  })

  await expect(page.locator('.mix-progress [aria-label="Open full player"]')).toBeDisabled()
  await expect(slider).toBeDisabled()
  await expect(slider).toHaveAttribute('max', '0')
  await expect(scrubber).toHaveAttribute('data-disabled', 'true')
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(false)
  const bounds = await surfaceBox(surface)
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width, bounds.y + bounds.height / 2)
  await page.mouse.up()
  expect((await platform(page)).seeks).toHaveLength(0)
  await expect(page.locator('.mix-progress .player-touch-preview')).toHaveCount(0)
  await disposeFixture(page)
})

test('MixProgress stops seeking while the fullscreen player covers it', async ({ page }, info) => {
  const { slider, surface } = await mountFixture(page, info, 60, { mode: 'mix' })
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(true)
  await page.locator('.mix-progress [aria-label="Open full player"]').click()
  await page.getByRole('button', { name: 'Settle fullscreen', exact: true }).click()
  await expect(slider).toHaveValue('0')
  const bounds = await surfaceBox(surface)
  const seeksBefore = (await platform(page)).seeks.length
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width, bounds.y + bounds.height / 2)
  await page.mouse.up()
  expect((await platform(page)).seeks).toHaveLength(seeksBefore)
  await expect(page.locator('.mix-progress .player-touch-preview')).toHaveCount(0)
  await expect(slider).toHaveValue('0')
  await disposeFixture(page)
})

test('clearing the current track cancels a held mix preview without a commit', async ({
  page,
}, info) => {
  const { slider, surface, scrubber } = await mountFixture(page, info, 60, { mode: 'mix' })
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(true)
  const bounds = await surfaceBox(surface)
  await page.mouse.move(bounds.x + bounds.width * 0.25, bounds.y + bounds.height / 2)
  await page.mouse.down()
  await expect(slider).toHaveValue('15')
  await expect(page.locator('.mix-progress .player-touch-preview')).toBeVisible()
  const clearButton = page.getByRole('button', { name: 'Clear fixture', exact: true })
  await clearButton.evaluate((button) => {
    if (button instanceof HTMLButtonElement) button.click()
  })
  await expect(clearButton).toHaveAttribute('data-status', 'complete')
  await expect(scrubber).not.toHaveAttribute('data-pressed', '')
  await expect(slider).toBeDisabled()
  await expect(page.locator('.mix-progress .player-touch-preview')).toHaveCount(0)
  await page.mouse.up()
  await expect.poll(async () => (await platform(page)).seeks).toHaveLength(0)
  await disposeFixture(page)
})

test('unknown duration disables seeking without emitting previews or commits', async ({
  page,
}, info) => {
  await page.route('**/audio.wav', (route) => route.abort())
  const output = info.outputPath('home-touch-unknown.js')
  const entry = fileURLToPath(new URL('./player-home-touch/client.ts', import.meta.url))
  await build('bun', ['build', entry, '--target=browser', '--format=esm', `--outfile=${output}`])
  await page.route('http://player-fixture.test/', (route) =>
    route.fulfill({ contentType: 'text/html', body: fixtureHtml }),
  )
  await page.goto('http://player-fixture.test/')
  await page.addScriptTag({ path: output, type: 'module' })
  await action(page, 'Start fixture')
  await page.getByRole('button', { name: 'Open scrubber', exact: true }).click()
  await expect
    .poll(async () => (await evidence(page)).some((entry) => entry.kind === 'scrubber-mounted'))
    .toBe(false)

  const slider = page.locator('.player-touch-input')
  await expect(slider).toBeDisabled()
  await expect(slider).toHaveValue('0')
  await expect(slider).toHaveAttribute('max', '0')
  const bounds = await page.locator('.player-touch-surface').boundingBox()

  if (!bounds) throw new Error('Missing disabled touch surface')
  await page.mouse.move(bounds.x + bounds.width / 2, bounds.y + 22)
  await page.mouse.down()
  await page.mouse.move(bounds.x + bounds.width, bounds.y + 22)
  await page.mouse.up()
  expect((await platform(page)).seeks).toHaveLength(0)
  await expect(page.locator('.player-touch-preview')).toHaveCount(0)
  await disposeFixture(page)
})
