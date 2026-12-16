import { MicroPostScreenResponse } from '@gbfm/api/post'
import { Schema } from 'effect'

import type { PageDocument } from '../domain/page'
import { concreteSlug, parseCheckpoint } from '../features/reader/location'

export const ReaderHistoryEntry = Schema.Struct({
  slug: Schema.String,
  screen: MicroPostScreenResponse,
  older: Schema.NullOr(Schema.String),
  newer: Schema.NullOr(Schema.String),
})

export type ReaderHistoryEntry = typeof ReaderHistoryEntry.Type

export const publicTweet = (page: PageDocument | undefined, url: URL) => {
  const tweet = page?.tweet

  if (
    !tweet ||
    page.status !== 200 ||
    page.failure !== null ||
    page.principalKnown !== true ||
    page.url !== url.href ||
    concreteSlug(url) !== tweet.post.slug ||
    tweet.post.draft ||
    tweet.root.draft ||
    tweet.quote?.draft
  )
    return null

  return { ...tweet, replies: [] }
}

export const readerHistoryEntry = (page: PageDocument | undefined, url: URL) => {
  const screen = publicTweet(page, url)

  if (!screen) return null
  const slug = screen.post.slug
  const older = parseCheckpoint(page?.neighbours?.older)
  const newer = parseCheckpoint(page?.neighbours?.newer)

  return {
    slug,
    screen,
    older: older === slug ? null : older,
    newer: newer === slug ? null : newer,
  }
}

export const rememberReader = (
  history: ReadonlyArray<ReaderHistoryEntry>,
  entry: ReaderHistoryEntry,
) => [entry, ...history.filter((item) => item.slug !== entry.slug)].slice(0, 12)

export const forgetReader = (history: ReadonlyArray<ReaderHistoryEntry>, slug: string | null) =>
  slug && history.some((item) => item.slug === slug)
    ? history.filter((item) => item.slug !== slug)
    : history
