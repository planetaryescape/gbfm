import { expect, test } from '@playwright/test'
import type { Page } from '@playwright/test'

import { expectNativeReady } from './fixtures/native-ready'

const readerGeometry = (page: Page) =>
  page.locator('.tweet-reader-rail:visible').evaluate((rail) =>
    [
      '.tweet-reader-date',
      '.tweet-reader-navigation',
      '.tweet-reader-progress',
      '.reader-tools',
      '.reader-unread-row',
      '.reader-unread-row .reader-option',
      '.reader-unread-row svg',
    ].map((selector) => {
      const element = rail.querySelector(selector)
      if (!element) throw new Error(`Missing ${selector}`)
      const { x, y, width, height } = element.getBoundingClientRect()
      return { x, y, width, height }
    }),
  )

test('desktop Back reuses the initial tweet while both network reads are blocked', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.route('**/api/content/posts/micro/e2e-archive-one/screen?part=main', (route) =>
    route.abort(),
  )
  await page.goto('/tweet/e2e-archive-one')
  await expectNativeReady(page)
  const article = page.locator('[data-reader-article]:visible')
  const bounds = await article.boundingBox()
  const rail = page.locator('.tweet-reader-navigation:visible')
  const controls = await rail.boundingBox()
  const geometry = await readerGeometry(page)
  await rail.getByRole('link', { name: 'Previous tweet' }).click()
  await expect(page.locator('[data-tweet-swipe="e2e-archive-two"]:visible')).toBeVisible()
  const release = Promise.withResolvers<void>()
  await page.route('**/tweet/e2e-archive-one?__data=1', async (route) => {
    await release.promise
    await route.continue()
  })
  try {
    await page.goBack()
    const preview = page.locator('[data-reader-preview="e2e-archive-one"]')
    await expect(preview).toBeVisible()
    await expect(page.locator('[data-reader-loading]')).toHaveCSS('opacity', '1')
    expect(await readerGeometry(page)).toEqual(geometry)
    expect(await preview.boundingBox()).toEqual(bounds)
    expect(await rail.boundingBox()).toEqual(controls)
    await expect(rail.getByRole('link', { name: 'Previous tweet' })).toBeVisible()
    release.resolve()
    await expect(preview).toHaveCount(0)
    expect(await readerGeometry(page)).toEqual(geometry)
    expect(await article.boundingBox()).toEqual(bounds)
  } finally {
    release.resolve()
  }
})

test('signed-in reader keeps its position through cold navigation and failed history writes', async ({
  page,
}) => {
  await page.goto('/auth/sign-in')
  await expectNativeReady(page)
  await page.getByRole('textbox', { name: 'Email', exact: true }).fill('creator@gbfm.local')
  await page.getByRole('textbox', { name: 'Password', exact: true }).fill('LocalTest123!')
  await page.getByRole('button', { name: 'Sign in', exact: true }).click()
  await expect(page).toHaveURL(/\/dashboard$/)
  const screen = Promise.withResolvers<void>()
  const pageData = Promise.withResolvers<void>()
  await page.route('**/api/content/posts/micro/*/screen?part=main', async (route) => {
    await screen.promise
    await route.continue()
  })
  await page.route(
    '**/tweet/e2e-archive-two?__data=1',
    async (route) => {
      await pageData.promise
      await route.abort()
    },
    { times: 1 },
  )
  await page.route('**/api/content/posts/micro/e2e-archive-two/seen', (route) => route.abort())
  try {
    await page.goto('/tweet/e2e-archive-one')
    await expectNativeReady(page)
    const controls = page.getByRole('navigation', { name: 'Tweet reader', exact: true })
    const article = page.locator('[data-reader-article]:visible')
    const controlsBefore = await controls.boundingBox()
    const geometry = await readerGeometry(page)
    const top = (await article.boundingBox())?.y
    expect(top).toBeDefined()
    await controls.getByRole('link', { name: 'Previous tweet' }).click()
    const outgoing = page.locator('[data-reader-preview="e2e-archive-one"]')
    await expect(outgoing).toBeVisible()
    expect(await readerGeometry(page)).toEqual(geometry)
    expect((await outgoing.boundingBox())?.y).toBe(top)
    expect(await controls.boundingBox()).toEqual(controlsBefore)
    screen.resolve()
    const preview = page.locator('[data-reader-preview="e2e-archive-two"]')
    await expect(preview).toBeVisible()
    const bounds = await preview.boundingBox()
    expect(bounds?.y).toBe(top)
    await expect(page.locator('main textarea:visible')).toHaveCount(0)
    const replies = page.getByRole('heading', { name: 'Replies', exact: true })
    const repliesBefore = await replies.boundingBox()
    pageData.resolve()
    const retry = page.getByRole('button', { name: 'Retry', exact: true })
    await expect(retry).toBeVisible()
    expect(await readerGeometry(page)).toEqual(geometry)
    expect(await preview.boundingBox()).toEqual(bounds)
    expect(await controls.boundingBox()).toEqual(controlsBefore)
    await retry.evaluate((button: HTMLButtonElement) => button.click())
    await expect(page.getByRole('button', { name: 'Retry saving history' })).toBeVisible()
    expect(await readerGeometry(page)).toEqual(geometry)
    await expect(page.locator('main textarea[name="content"]')).toBeVisible()
    expect(await article.boundingBox()).toEqual(bounds)
    expect(await controls.boundingBox()).toEqual(controlsBefore)
    expect(await replies.boundingBox()).toEqual(repliesBefore)
  } finally {
    screen.resolve()
    pageData.resolve()
  }
})

test('a public preview keeps the reader in place without recording an early or duplicate visit', async ({
  page,
}) => {
  const release = Promise.withResolvers<void>()
  const requested = Promise.withResolvers<void>()
  const seen: Array<string> = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && request.url().endsWith('/seen'))
      seen.push(new URL(request.url()).pathname)
  })
  await page.goto('/tweet/e2e-archive-one')
  await expectNativeReady(page)
  const source = page.locator('[data-tweet-swipe="e2e-archive-one"]')
  await expect(source).toHaveAttribute('data-swipe-ready', 'true')
  await expect.poll(() => seen.filter((path) => path.includes('/e2e-archive-one/')).length).toBe(1)
  const controls = page.getByRole('navigation', { name: 'Tweet reader', exact: true })
  const bounds = await controls.boundingBox()
  expect(bounds).not.toBeNull()
  await page.route('**/tweet/e2e-archive-two?__data=1', async (route) => {
    requested.resolve()
    await release.promise
    await route.continue()
  })

  try {
    await page.getByRole('link', { name: 'Previous tweet', exact: true }).click()
    await requested.promise
    const preview = page.locator('[data-reader-preview="e2e-archive-two"]')
    await expect(preview).toBeVisible()
    await expect(source).toBeHidden()
    await expect(page.locator('[data-reader-loading]')).toHaveCSS('opacity', '1')
    await expect(page.locator('main textarea[name="content"]')).not.toBeVisible()
    expect(await controls.boundingBox()).toEqual(bounds)
    const previewBounds = await preview.boundingBox()
    expect(previewBounds).not.toBeNull()
    expect(seen.filter((path) => path.includes('/e2e-archive-two/'))).toHaveLength(0)
    release.resolve()
    await expect(page.locator('[data-tweet-swipe="e2e-archive-two"]')).toHaveAttribute(
      'data-swipe-ready',
      'true',
    )
    await expect
      .poll(() => seen.filter((path) => path.includes('/e2e-archive-two/')).length)
      .toBe(1)
    await expect(preview).toHaveCount(0)
    await expect(page.locator('[data-reader-loading]')).toHaveCount(0)
    await expect(page.locator('[data-reader-article]:visible')).not.toBeFocused()
    expect(await controls.boundingBox()).toEqual(bounds)
    expect(await page.locator('[data-reader-article]:visible').boundingBox()).toEqual(previewBounds)
    expect(seen.filter((path) => path.includes('/e2e-archive-one/'))).toHaveLength(1)
  } finally {
    release.resolve()
  }
})
