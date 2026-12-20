import { RichContentDocument, SafeUrl, type RichContentBlock } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { expect, test, type Page } from '@playwright/test'
import { Data, Schema } from 'effect'

import { ContentItem } from '../src/domain/content-item'
import { pageFixture } from '../src/server/page-fixture.test-support'

const path = '/editorial/video-dialog-fixture'

const videoTitle = 'Fixture performance'

const { ExternalMediaEmbed } = Data.taggedEnum<RichContentBlock>()

const safeUrl = Schema.decodeUnknownSync(SafeUrl)

const parsed = parseRichContent('Intro.\n\n## Chapter\n\n### Performance\n\nA listening note.')

const richContent = Schema.decodeUnknownSync(RichContentDocument)({
  ...parsed.document,
  layout: 'spotlight',
  blocks: [
    ...parsed.document.blocks,
    ExternalMediaEmbed({
      provider: 'youtube',
      canonicalUrl: safeUrl('https://www.youtube.com/watch?v=fixture'),
      embedUrl: safeUrl('https://www.youtube-nocookie.com/embed/fixture'),
      title: videoTitle,
      aspectRatio: 16 / 9,
    }),
  ],
})

const openFixture = async (page: Page) => {
  await page.route('https://i.ytimg.com/**', (route) => route.abort())
  await page.route('https://www.youtube-nocookie.com/embed/**', (route) =>
    route.fulfill({
      contentType: 'text/html',
      body: '<button>Player control</button>',
    }),
  )
  await page.goto('/editorial')
  await expect(page.locator('html')).toHaveAttribute('data-gbfm-hydrated', 'true')
  await page.route(`**${path}?*`, (route) => {
    const url = new URL(route.request().url())
    url.searchParams.delete('__data')
    const fixture = pageFixture(path)

    return route.fulfill({
      json: {
        ...fixture.flags,
        url: url.href,
        title: 'Video dialog fixture',
        items: [
          ContentItem.make({
            id: 'video-dialog-fixture',
            slug: 'video-dialog-fixture',
            title: 'Video dialog fixture',
            description: null,
            href: path,
            imageUrl: null,
            meta: null,
            content: '',
            richContent,
            draft: false,
            audioUrl: null,
            audioType: null,
            show: null,
            creators: [],
            tags: [],
            streamingLinks: [],
          }),
        ],
      },
    })
  })
  await page.evaluate((href) => {
    const link = document.createElement('a')
    link.href = href
    document.body.append(link)
    link.click()
    link.remove()
  }, `${path}?at=1.1`)
  await expect(page.getByRole('button', { name: `Play video: ${videoTitle}` })).toBeVisible()
}

for (const viewport of [
  { width: 1280, height: 900 },
  { width: 390, height: 844 },
]) {
  test(`video Close is compact and reachable at ${viewport.width}px`, async ({ page }) => {
    await page.setViewportSize(viewport)
    await openFixture(page)
    await page.getByRole('button', { name: `Play video: ${videoTitle}` }).click()
    const close = page.getByRole('button', { name: 'Close video', exact: true })
    await expect(close).toBeVisible()
    await expect(close).toBeFocused()
    const bounds = await close.boundingBox()
    expect(bounds?.height).toBeGreaterThanOrEqual(44)
    expect(bounds?.width).toBeLessThanOrEqual(140)
    expect(bounds?.x).toBeGreaterThan(viewport.width / 2)
    await expect(close).toBeInViewport()
    await expect(page.locator('.video-dialog-panel')).toHaveCSS('border-radius', '0px')
    await expect(close).toHaveCSS('border-radius', '0px')
    await expect(page.locator('iframe[allowfullscreen]')).toHaveAttribute(
      'referrerpolicy',
      'strict-origin-when-cross-origin',
    )
    await close.click()
    await expect(close).not.toBeVisible()
    await expect(page.locator('iframe[allowfullscreen]')).toHaveCount(0)
  })
}

test('Escape closes from the toolbar and returns focus to the video poster', async ({ page }) => {
  await openFixture(page)
  const poster = page.getByRole('button', { name: `Play video: ${videoTitle}` })
  await poster.focus()
  await page.keyboard.press('Enter')
  await expect(page.getByRole('button', { name: 'Close video', exact: true })).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(page.getByRole('button', { name: 'Close video', exact: true })).not.toBeVisible()
  await expect(poster).toBeFocused()
  await expect(page).toHaveURL(/at=1\.1$/)
})

test('Escape closes when focus is on the popup itself', async ({ page }) => {
  await openFixture(page)
  const poster = page.getByRole('button', { name: `Play video: ${videoTitle}` })
  await poster.click()
  const popup = page.locator('.video-dialog-panel')
  await popup.focus()
  await expect(popup).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(popup).not.toBeVisible()
  await expect(poster).toBeFocused()
})

test('Escape closes the video before a page-level keyboard handler cancels it', async ({
  page,
}) => {
  await openFixture(page)
  await page.evaluate(() => {
    document.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') event.preventDefault()
    })
  })
  const poster = page.getByRole('button', { name: `Play video: ${videoTitle}` })
  await poster.click()
  const close = page.getByRole('button', { name: 'Close video', exact: true })
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(close).not.toBeVisible()
  await expect(page.locator('iframe[allowfullscreen]')).toHaveCount(0)
  await expect(poster).toBeFocused()
})

test('Escape used during text composition does not dismiss the video', async ({ page }) => {
  await openFixture(page)
  await page.getByRole('button', { name: `Play video: ${videoTitle}` }).click()
  const close = page.getByRole('button', { name: 'Close video', exact: true })
  await expect(close).toBeFocused()
  await close.dispatchEvent('keydown', { key: 'Escape', isComposing: true })
  await expect(close).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(close).not.toBeVisible()
})

test('keyboard users can return from the cross-origin player to Close and dismiss with Escape', async ({
  page,
}) => {
  await openFixture(page)
  const poster = page.getByRole('button', { name: `Play video: ${videoTitle}` })
  await poster.click()
  const close = page.getByRole('button', { name: 'Close video', exact: true })
  await expect(close).toBeVisible()
  await page
    .frameLocator('iframe[allowfullscreen]')
    .getByRole('button', { name: 'Player control' })
    .click()
  expect(await page.evaluate(() => document.activeElement?.tagName)).toBe('IFRAME')
  await page.keyboard.press('Shift+Tab')
  await expect(close).toBeFocused()
  await page.keyboard.press('Escape')
  await expect(close).not.toBeVisible()
  await expect(poster).toBeFocused()
  await expect(page).toHaveURL(/at=1\.1$/)
})

test('backdrop dismissal restores the article without leaving a playing iframe', async ({
  page,
}) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await openFixture(page)
  const poster = page.getByRole('button', { name: `Play video: ${videoTitle}` })
  await poster.click()
  const close = page.getByRole('button', { name: 'Close video', exact: true })
  await expect(close).toBeVisible()
  await page.locator('.video-dialog-backdrop').click({ position: { x: 2, y: 2 } })
  await expect(close).not.toBeVisible()
  await expect(page.locator('iframe[allowfullscreen]')).toHaveCount(0)
  await expect(poster).toBeFocused()
})

test('reader shortcuts do not change article position while the video dialog is open', async ({
  page,
}) => {
  await openFixture(page)
  await page.getByRole('button', { name: `Play video: ${videoTitle}` }).click()
  const close = page.getByRole('button', { name: 'Close video', exact: true })
  await expect(close).toBeFocused()
  await page.keyboard.press('ArrowRight')
  await expect(page).toHaveURL(/at=1\.1$/)
  await expect(close).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(close).not.toBeVisible()
})
