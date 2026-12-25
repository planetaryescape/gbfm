import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'

import type { ContentItem } from '../../domain/content-item'
import type { SpotlightBanner } from '../../domain/editorial/spotlight-presentation'
import { formatDate } from '../../domain/format/date'
import { artwork } from '../../ui/artwork'
import { glyph } from '../../ui/icons'
import { spotlightBanner } from '../../ui/spotlight-banner'
import { CreatorLinks } from './cards'

export const DraftNotice = <M>(h: Html.H<M>, slug: string) =>
  h.aside
    .attr('aria-label', 'Private draft')
    .class(
      'my-6 flex flex-wrap items-center justify-between gap-4 rounded-sm border border-highlight/40 bg-highlight/10 p-4',
    )
    .children(
      h.div.children(
        h.span
          .class(
            'inline-flex w-fit rounded-sm border border-highlight/40 bg-highlight/10 px-2 py-1 text-xs font-bold uppercase tracking-wide text-foreground',
          )
          .children('Draft'),
        h.p
          .class('m-0 mt-2 text-sm text-muted-foreground')
          .children('Only you and your co-authors can read this unpublished post.'),
      ),
      h.a
        .attr('href', `/new/editorial?edit=${encodeURIComponent(slug)}`)
        .class('btn btn-sm shrink-0')
        .children('Edit draft'),
    )

export const ContentMasthead = <M, R = never, A = never>(
  h: Html.H<M>,
  item: ContentItem,
  kind: string,
  banner: SpotlightBanner | null,
  aside?: View.Content<M, R>,
  actions?: View.Content<M, A>,
) =>
  h.header
    .class(
      banner
        ? 'spotlight-masthead'
        : `flex flex-col gap-6 pt-6 sm:flex-row sm:gap-8 sm:pt-8 ${kind === 'mixes' ? '' : 'sm:items-end'}`,
    )
    .children(
      banner
        ? spotlightBanner(h, banner.src, banner.alt)
        : artwork(
            h,
            item.imageUrl,
            '',
            '(min-width: 1024px) 256px, (min-width: 640px) 208px, 192px',
            true,
            'aspect-square w-48 shrink-0 bg-muted object-cover rounded-sm shadow-2xl sm:w-52 lg:w-64',
          ),
      h.div
        .class(kind === 'mixes' ? 'flex min-w-0 flex-col sm:justify-center' : 'min-w-0 pb-1')
        .children(
          kind === 'editorial' &&
            !banner &&
            h.p.class('m-0 mb-2 text-sm text-muted-foreground').children('Editorial'),
          h.h1
            .class(
              `m-0 break-words font-black tracking-tighter text-foreground ${
                kind === 'mixes'
                  ? '-ml-[0.05em] text-[clamp(2rem,4vw,3rem)] leading-none'
                  : 'text-[clamp(2rem,5vw,4rem)] leading-[0.95]'
              }`,
            )
            .children(item.title),
          h.p
            .class('mt-3 flex flex-wrap items-center gap-x-2 text-sm text-muted-foreground')
            .children(...MastheadFacts(h, item, kind)),
          actions,
        ),
      aside,
    )

const MastheadFacts = <M>(h: Html.H<M>, item: ContentItem, kind: string) =>
  [
    kind === 'mixes' &&
      item.show &&
      h.a
        .key('show')
        .attr('href', `/shows/${encodeURIComponent(item.show.slug)}`)
        .class('font-semibold text-foreground no-underline hover:text-highlight hover:underline')
        .children(item.show.title),
    (item.creators?.length ?? 0) > 0 && h.span.key('creators').children(CreatorLinks(h, item)),
    item.meta && h.time.key('date').attr('datetime', item.meta).children(formatDate(item.meta)),
  ]
    .filter((fact) => Boolean(fact))
    .flatMap((fact, index) => [
      index > 0 && h.span.key(`separator-${index}`).attr('aria-hidden', 'true').children('·'),
      fact,
    ])

const chip =
  'inline-flex h-7 items-center gap-1.5 rounded-sm bg-muted px-2.5 text-xs font-semibold text-muted-foreground no-underline hover:bg-highlight hover:text-highlight-foreground'

export const ContentMeta = <M>(h: Html.H<M>, item: ContentItem) =>
  h.div.class('mt-6 flex flex-wrap gap-2').children(
    (item.streamingLinks?.length ?? 0) > 0 &&
      h.nav
        .attr('aria-label', 'Listen on')
        .class('contents')
        .children(
          (item.streamingLinks ?? []).map((stream) =>
            h.a
              .key(stream.url)
              .attr('href', stream.url)
              .attr('target', '_blank')
              .attr('rel', 'noopener noreferrer')
              .class(chip)
              .children(stream.platform, glyph(h, 'externalLink', 'h-3 w-3')),
          ),
        ),
    (item.tags?.length ?? 0) > 0 &&
      h.nav
        .attr('aria-label', 'Tags')
        .class('contents')
        .children(
          (item.tags ?? []).map((tag) =>
            h.a
              .key(tag)
              .attr('href', `/tags/${encodeURIComponent(tag)}`)
              .class(chip)
              .children(`#${tag}`),
          ),
        ),
  )

export const EmailUpdatesInvite = <M>(h: Html.H<M>) =>
  h.aside
    .attr('aria-label', 'Email updates')
    .class(
      'mt-12 flex max-w-prose flex-wrap items-center gap-x-3 border-t border-border/60 pt-3 text-xs text-muted-foreground',
    )
    .children(
      h.p
        .class('m-0 min-w-0 text-xs leading-5')
        .children('New mixes, notable drops, and occasional news. Free, no account needed.'),
      h.a
        .attr('href', '/subscribe')
        .class(
          'inline-flex min-h-11 shrink-0 items-center gap-1.5 font-semibold text-foreground underline-offset-4 hover:text-highlight hover:underline',
        )
        .children(glyph(h, 'mail', 'h-4 w-4'), 'Get email updates'),
    )
