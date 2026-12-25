import { RichContentDocument, type RichContentBlock } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { expect, test, type Page } from '@playwright/test'
import { Data, Schema } from 'effect'

import type { PageDocument } from '../src/domain/page'

const path = '/editorial/review-fixture'

const storageKey = `gbfm:spotlight:${path}`

const { MusicEmbed } = Data.taggedEnum<RichContentBlock>()

const richContent = Schema.decodeUnknownSync(RichContentDocument)({
  version: 1,
  blocks: [
    ...parseRichContent(
      'A synthetic introduction.\n\n## First chapter\n\nAn opener.\n\n### First record\n\nA listening note.\n\n### Second record\n\nAnother note.',
    ).document.blocks,
    MusicEmbed({
      music: {
        entityType: 'track',
        entityId: 'fixture-track',
        title: 'Synthetic track',
        artists: ['Fixture artist'],
        description: null,
        imageUrl: null,
        canonicalUrl: 'https://open.spotify.com/track/FixtureTrack',
        links: [{ platform: 'spotify', url: 'https://open.spotify.com/track/FixtureTrack' }],
        tracks: [],
      },
      genres: [],
      blurb: null,
      showTracks: false,
    }),
  ],
  layout: 'spotlight',
})

const open = async (
  page: Page,
  at: string | null,
  stored: string | null = null,
  options: { draft?: boolean; document?: typeof RichContentDocument.Type } = {},
) => {
  await page.goto('/editorial')
  await expect(page.locator('html')).toHaveAttribute('data-gbfm-hydrated', 'true')
  await page.evaluate(
    ({ key, stored }) => {
      localStorage.setItem(key, JSON.stringify({ at: stored, seen: ['intro', 'obsolete'] }))
    },
    { key: storageKey, stored },
  )
  await page.route(`**${path}?*`, (route) => {
    const url = new URL(route.request().url())
    url.searchParams.delete('__data')

    const document: PageDocument = {
      url: url.href,
      status: 200,
      principal: null,
      items: [
        {
          id: 'review-fixture',
          slug: 'review-fixture',
          title: 'Synthetic spotlight',
          description: 'Synthetic review evidence.',
          imageUrl: null,
          href: path,
          meta: null,
          content: '',
          richContent: options.document ?? richContent,
          draft: options.draft ?? false,
          audioUrl: null,
          audioType: null,
          show: null,
          creators: [],
          tags: [],
          streamingLinks: [],
        },
      ],
      title: 'Synthetic spotlight',
      description: 'Synthetic review evidence.',
      requestId: 'review-fixture',
      renderedAt: 0,
      skipSeen: false,
      tweet: null,
      neighbours: null,
      dashboard: null,
      profile: null,
      shows: null,
      changelog: null,
      publicAction: null,
      metadata: null,
      failure: null,
    }

    return route.fulfill({ json: document })
  })
  await page.evaluate(
    (href) => {
      const link = document.createElement('a')
      link.href = href
      link.textContent = 'Open synthetic spotlight'
      document.body.append(link)
      link.click()
      link.remove()
    },
    at === null ? path : `${path}?at=${encodeURIComponent(at)}`,
  )
  await expect(page.locator('.spotlight-stage')).toBeVisible()
}

for (const [label, viewport] of [
  ['desktop', { width: 1280, height: 900 }],
  ['mobile', { width: 390, height: 844 }],
] as const) {
  test(`${label} intro pairs Start with a direct Spotify call to action`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await open(page, null)
    await expect(page.getByRole('navigation', { name: 'Move through the article' })).toHaveCount(0)
    const intro = page.locator('.spotlight-intro')
    const actions = page.locator('.spotlight-intro-actions')
    const start = actions.getByRole('button', { name: 'Start', exact: true })
    const spotify = actions.getByRole('button', { name: 'Connect Spotify', exact: true })
    await expect(start).toBeVisible()
    await expect(spotify).toBeVisible()
    await expect(intro.locator('details')).toHaveCount(0)
    await expect(start).toHaveClass(/spotlight-up-next/)
    await expect(spotify).not.toHaveClass(/btn-primary/)
    await expect(spotify.locator('svg path')).toHaveCount(1)
    await expect(actions).toContainText(
      'To play the music here, you’ll need Spotify Premium and Spotify open on a device.',
    )

    const first = await start.boundingBox()
    const second = await spotify.boundingBox()

    if (!first || !second) throw new Error('Expected cover action layout boxes')

    expect(first.height).toBeGreaterThanOrEqual(44)
    expect(second.height).toBeGreaterThanOrEqual(44)
    // Start is now a queue-style card in the cover, not an inline prose action.
    expect(first.x).toBeGreaterThanOrEqual(0)
    expect(first.x + first.width).toBeLessThanOrEqual(viewport.width)
    expect(second.x + second.width).toBeLessThanOrEqual(viewport.width)
    expect(first.y + first.height <= second.y + 1 || second.x >= first.x + first.width - 1).toBe(
      true,
    )

    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    await start.click()
    await expect(page.locator('.spotlight-moment')).toContainText('An opener.')
    await expect(page.locator('.spotlight-moment')).toContainText('First record')
    await expect(page.getByRole('navigation', { name: 'Move through the article' })).toBeVisible()
  })
}

test('email updates invite appears only after the final entry', async ({ page }) => {
  const invite = page.getByRole('link', { name: 'Get email updates', exact: true })

  for (const at of [null, '1', '1.2']) {
    await open(page, at)
    await expect(invite).toHaveCount(0)
  }

  await open(page, 'end')
  await expect(invite).toHaveCount(1)
  await expect(invite).toHaveAttribute('href', '/subscribe')
  await invite.scrollIntoViewIfNeeded()
  await expect(invite).toBeInViewport()
})

test('focused reading region shows a restrained indicator while controls keep their focus ring', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await open(page, '1.2')
  const stage = page.getByRole('region', { name: 'Current editorial entry' })
  await page.getByRole('button', { name: 'Previous entry', exact: true }).focus()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(/at=1\.1$/)
  await stage.focus()
  expect(await stage.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await expect(stage).toHaveCSS('outline-style', 'none')
  await expect(stage.getByRole('heading', { name: 'First record' })).toHaveCSS(
    'text-decoration-line',
    'underline',
  )

  const back = page.getByRole('button', { name: 'Previous entry', exact: true })
  await back.focus()
  await expect(back).toBeFocused()
  expect(await back.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await expect(back).toHaveCSS('outline-style', 'solid')
  await expect(back).toHaveCSS('outline-width', '2px')

  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(new RegExp(`${path}$`))
  await expect(stage).toBeFocused()
  expect(await stage.evaluate((element) => element.matches(':focus-visible'))).toBe(true)
  await expect(stage).toHaveCSS('outline-style', 'none')
  const prose = stage.locator('.spotlight-intro-prose > *')
  await expect(prose.first()).toContainText('A synthetic introduction.')

  for (const block of await prose.all())
    await expect(block).toHaveCSS('text-decoration-line', 'none')
})

for (const [label, viewport] of [
  ['desktop', { width: 1440, height: 900 }],
  ['short desktop', { width: 1440, height: 633 }],
  ['mobile', { width: 390, height: 844 }],
] as const) {
  for (const draft of [false, true]) {
    test(
      label + (draft ? ' draft' : ' published') + ' long entries use only document scrolling',
      async ({ page }) => {
        await page.setViewportSize(viewport)
        await page.emulateMedia({ reducedMotion: 'reduce' })
        await open(page, '1.2', null, {
          draft,
          document: Schema.decodeUnknownSync(RichContentDocument)({
            ...richContent,
            blocks: [
              ...richContent.blocks,
              ...parseRichContent(
                Array.from(
                  { length: 30 },
                  (_, index) => 'Listening note ' + (index + 1) + '.',
                ).join('\n\n'),
              ).document.blocks,
            ],
          }),
        })
        await expect(page.getByRole('complementary', { name: 'Private draft' })).toHaveCount(
          draft ? 1 : 0,
        )
        const stage = page.getByRole('region', { name: 'Current editorial entry' })
        await expect(stage).toHaveCSS('overflow-y', 'visible')
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollHeight))
          .toBeGreaterThan(viewport.height)
        // Assert there is no independent reader scroller, not merely a hidden scrollbar.
        expect(
          await stage.evaluate((element) => element.scrollHeight - element.clientHeight),
        ).toBeLessThanOrEqual(1)
        const frame = await stage.boundingBox()

        if (!frame) throw new Error('Expected reader stage')

        await page.mouse.move(frame.x + 20, Math.max(100, frame.y + 20))
        await page.mouse.wheel(0, 500)
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
        expect(await stage.evaluate((element) => element.scrollTop)).toBe(0)

        await stage.focus()
        await page.keyboard.press('g')
        await page.keyboard.press('g')
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBe(0)
        await page.keyboard.press('j')
        await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(0)
        expect(await stage.evaluate((element) => element.scrollTop)).toBe(0)
        await page.keyboard.press('G')
        await expect(stage.getByText('Listening note 30.', { exact: true })).toBeInViewport()

        await page.getByRole('button', { name: 'Previous entry', exact: true }).click()
        await expect(page).toHaveURL(/at=1\.1$/)
        await expect(stage.getByRole('heading', { name: 'First record' })).toBeInViewport()
        await page.locator('.spotlight-contents-toggle').click()
        await page.getByRole('button', { name: /^Intro/ }).click()
        await expect(page).toHaveURL(new RegExp(path + '$'))
        await expect(stage.locator('.spotlight-intro')).toBeVisible()
        await expect(stage).toHaveCSS('overflow-y', 'visible')
      },
    )
  }
}

for (const at of [null, 'end']) {
  test(`draft ${at ?? 'intro'} keeps its natural document layout`, async ({ page }) => {
    await page.setViewportSize({ width: 1280, height: 633 })
    await open(page, at, null, { draft: true })
    await expect(page.getByRole('complementary', { name: 'Private draft' })).toBeVisible()
    await expect(page.locator('.spotlight-stage')).toHaveCSS('overflow-y', 'visible')
    await expect(page.locator('.spotlight-detail')).toHaveCSS('display', 'block')
  })
}

test('mobile draft entries retain document scrolling', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 })
  await open(page, '1.2', null, { draft: true })
  await expect(page.getByRole('complementary', { name: 'Private draft' })).toBeVisible()
  await expect(page.locator('.spotlight-stage')).toHaveCSS('overflow-y', 'visible')
  await expect(page.locator('.spotlight-detail')).toHaveCSS('display', 'block')
})

for (const action of ['Play', 'Queue', 'Save']) {
  test(`Spotify ${action} 403 uses action-specific recovery guidance`, async ({ page }) => {
    await page.addInitScript(() =>
      localStorage.setItem(
        'spotify-effect:tokens',
        JSON.stringify({
          accessToken: 'synthetic-token',
          refreshToken: 'synthetic-refresh',
          accessTokenExpiresAt: Date.now() + 3600000,
        }),
      ),
    )
    await page.route('https://api.spotify.com/v1/**', (route) => {
      const url = new URL(route.request().url())

      if (url.pathname === '/v1/me')
        return route.fulfill({
          json: {
            id: 'fixture',
            display_name: 'Fixture Listener',
            product: 'premium',
            type: 'user',
            uri: 'spotify:user:fixture',
            href: 'https://api.spotify.com/v1/users/fixture',
            external_urls: { spotify: 'https://open.spotify.com/user/fixture' },
            images: [],
          },
        })

      if (url.pathname === '/v1/me/player/devices')
        return route.fulfill({
          json: {
            devices: [
              {
                id: 'fixture-device',
                is_active: true,
                is_private_session: false,
                is_restricted: false,
                name: 'Fixture speaker',
                type: 'Computer',
                volume_percent: 50,
              },
            ],
          },
        })

      return route.fulfill({
        status: 403,
        json: { error: { status: 403, message: 'Fixture forbidden', reason: 'PREMIUM_REQUIRED' } },
      })
    })
    await open(page, '1.2')
    const trigger = page.getByRole('button', { name: action, exact: true })
    const feedback = page.getByRole('alert').filter({
      hasText:
        action === 'Save'
          ? 'Reconnect Spotify'
          : 'Spotify Premium is required to control playback.',
    })
    await trigger.click()
    await expect(feedback).toBeVisible()
    await expect(feedback).toHaveAttribute('data-spotify-toast', 'failed')
    await expect(page.locator('.spotlight-actions [role="status"]')).toHaveCount(0)
    await expect(trigger).toBeEnabled()
    await expect(trigger).toHaveAttribute('aria-busy', 'false')

    if (action !== 'Save') {
      await expect(
        page.getByText('Reconnect Spotify to allow saving to your library.'),
      ).toHaveCount(0)
    }

    await feedback.getByRole('button', { name: 'Dismiss Spotify notice' }).click()
    await expect(feedback).toHaveCount(0)
    await trigger.click()
    await expect(feedback).toBeVisible()
  })
}

test('invalid linked and saved positions resolve to the intro in the view, URL and storage', async ({
  page,
}) => {
  for (const [linked, stored] of [
    ['', '1.1'],
    ['2.3', null],
    [null, '2.3'],
  ] as const) {
    await open(page, linked, stored)
    await expect(
      page.getByRole('heading', { name: 'Synthetic spotlight', exact: true }),
    ).toBeVisible()
    await expect(page.locator('.spotlight-intro')).toContainText('A synthetic introduction.')
    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect
      .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), storageKey))
      .toEqual({ at: null, seen: ['intro'] })
    await page.unroute(`**${path}?*`)
  }
})

for (const reducedMotion of ['no-preference', 'reduce'] as const) {
  test(`contents activation restores owned focus with ${reducedMotion} motion`, async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion })
    await open(page, '1.1')
    const stage = page.getByRole('region', { name: 'Current editorial entry' })
    await page.locator('.spotlight-contents-toggle').click()
    const row = page.getByRole('button', { name: 'Second record', exact: true })
    await row.focus()
    await expect(row).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/at=1\.2$/)
    await expect(stage).toBeFocused()
    await expect(stage.getByRole('heading', { name: 'Second record' })).toBeVisible()

    const previous = page.getByRole('button', { name: 'Previous entry', exact: true })
    await previous.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/at=1\.1$/)
    await expect(previous).toBeFocused()

    const outside = page.getByRole('link', { name: 'Home', exact: true }).first()
    await outside.focus()
    await page.keyboard.press('ArrowRight')
    await expect(page).toHaveURL(/at=1\.2$/)
    await expect(outside).toBeFocused()
  })

  for (const width of [390, 1280]) {
    test(`keyboard navigation retains stage focus at ${width}px with ${reducedMotion} motion`, async ({
      page,
    }) => {
      await page.setViewportSize({ width, height: 900 })
      await page.emulateMedia({ reducedMotion })
      await open(page, '1.1')
      const stage = page.getByRole('region', { name: 'Current editorial entry' })
      const frame = await page.locator('.spotlight').boundingBox()
      await stage.focus()
      await expect(stage).toBeFocused()
      await page.evaluate(() => {
        const stage = document.querySelector('.spotlight-stage')
        stage?.setAttribute('data-focus-identity', 'original')
      })

      for (const [key, position, direction] of [
        ['ArrowRight', '1.2', 'forward'],
        ['h', '1.1', 'backward'],
        ['l', '1.2', 'forward'],
      ]) {
        await page.keyboard.press(key)
        await expect(page).toHaveURL(new RegExp(`at=${position?.replace('.', '\\.')}$`))
        await expect(stage).toBeFocused()
        await expect(stage).toHaveAttribute('data-focus-identity', 'original')
        await expect(stage).toHaveAttribute('aria-live', 'polite')
        await expect(stage).toHaveAttribute('data-direction', direction ?? '')
        await expect(stage.locator('.spotlight-step')).toHaveCSS(
          'animation-name',
          reducedMotion === 'reduce' ? 'none' : `spotlight-${direction}`,
        )
        await expect(stage.locator('.spotlight-step')).toHaveCSS(
          'animation-duration',
          reducedMotion === 'reduce' ? '0s' : '0.18s',
        )

        if (width === 1280) {
          const nextFrame = await page.locator('.spotlight').boundingBox()
          expect(nextFrame?.x).toBe(frame?.x)
          expect(nextFrame?.width).toBe(frame?.width)
        }
      }
    })
  }
}

for (const [label, viewport] of [
  ['desktop', { width: 1280, height: 900 }],
  ['mobile', { width: 390, height: 844 }],
] as const) {
  test(`${label} entry steps keep the reader shell in place and contents returns to a rail-free introduction`, async ({
    page,
  }) => {
    await page.setViewportSize(viewport)
    await open(page, '1.2')
    const pageRequests: Array<string> = []
    page.on('request', (request) => {
      if (new URL(request.url()).searchParams.has('__data')) pageRequests.push(request.url())
    })
    await page.route('**/*__data=1*', async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 1500))
      await route.fallback()
    })

    const controls = page.locator('.spotlight-rail')
    const stage = page.getByRole('region', { name: 'Current editorial entry' })
    const previous = page.getByRole('button', { name: 'Previous entry', exact: true })
    const toggle = page.locator('.spotlight-contents-toggle')
    const start = page.getByRole('button', { name: /^Intro/ })
    const progress = page.getByRole('progressbar', { name: 'Reading progress' })
    await expect(start).toBeHidden()
    await expect(progress).toBeVisible()
    await expect(progress).toHaveAttribute('aria-valuenow', '3')
    await controls.evaluate((element) => element.setAttribute('data-shell-identity', 'original'))
    await stage.evaluate((element) => element.setAttribute('data-shell-identity', 'original'))
    const controlsFrame = await controls.boundingBox()
    const stageTop = (await stage.boundingBox())?.y

    await previous.click()
    await expect(page).toHaveURL(/at=1\.1$/)
    await expect(stage.getByRole('heading', { name: 'First record' })).toBeVisible()
    await expect(progress).toBeVisible()
    await expect(progress).toHaveAttribute('aria-valuenow', '2')
    await page.keyboard.press('ArrowRight')
    await expect(page).toHaveURL(/at=1\.2$/)
    await expect(stage.getByRole('heading', { name: 'Second record' })).toBeVisible()

    await expect(page.locator('[aria-label="Loading page"]')).toHaveCount(0)
    await expect(controls).toHaveAttribute('data-shell-identity', 'original')
    await expect(stage).toHaveAttribute('data-shell-identity', 'original')
    expect(await controls.boundingBox()).toEqual(controlsFrame)
    expect((await stage.boundingBox())?.y).toBe(stageTop)

    const target = await previous.boundingBox()
    // The new rail uses a compact desktop Back link (WCAG 24px target),
    // while touch layouts retain the 44px control target.
    expect(target?.height).toBeGreaterThanOrEqual(label === 'mobile' ? 44 : 24)
    await toggle.click()
    await expect(start).toBeVisible()
    await expect(progress).toBeVisible()
    await toggle.click()
    await expect(start).toBeHidden()
    await expect(progress).toBeVisible()
    await toggle.click()

    if (label === 'mobile' && test.info().project.use.hasTouch) {
      await start.tap()
    } else {
      await start.focus()
      await expect(start).toBeFocused()
      await page.keyboard.press('Enter')
    }

    await expect(page).toHaveURL(new RegExp(`${path}$`))
    await expect(page.locator('.spotlight-intro')).toContainText('A synthetic introduction.')
    await expect(page.getByRole('button', { name: 'Start', exact: true })).toBeVisible()
    await expect(start).toBeHidden()
    // The cover deliberately unmounts the reading rail, but retains the stage and its focus.
    await expect(controls).toHaveCount(0)
    await expect(progress).toHaveCount(0)
    await expect(stage).toHaveAttribute('data-shell-identity', 'original')
    await expect(stage).toBeFocused()
    await expect(page.locator('[aria-label="Loading page"]')).toHaveCount(0)
    await expect
      .poll(() => page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), storageKey))
      .toMatchObject({ at: null })

    const stored: { seen: ReadonlyArray<string> } = await page.evaluate(
      (key) => JSON.parse(localStorage.getItem(key) ?? '{}'),
      storageKey,
    )

    expect([...stored.seen].sort()).toEqual(['1.1', '1.2', 'intro'])
    expect(
      await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth),
    ).toBe(true)
    expect(pageRequests).toEqual([])

    await page.getByRole('button', { name: 'Start', exact: true }).click()
    await expect(page).toHaveURL(/at=1\.1$/)
    await expect(controls).toBeVisible()
    await expect(progress).toHaveAttribute('aria-valuenow', '2')
    await expect(stage).toHaveAttribute('data-shell-identity', 'original')
    expect(pageRequests).toEqual([])
  })
}
