import type { Html } from '@effect/ui/html'
import type {
  CompiledPostResponse,
  MicroPostScreenPost,
  MicroPostScreenResponse,
} from '@gbfm/api/post'
import { spotifyEntityFromUrl } from '@gbfm/spotify/entity'
import { Predicate } from 'effect'

import type { Principal } from '../../domain/principal'
import { artwork } from '../../ui/artwork'
import { glyph } from '../../ui/icons'
import { richContent } from '../../ui/rich-content/fallback'
import { richContentView } from '../../ui/rich-content/render'
import { AppleActions } from '../apple-music/actions'
import { SpotifyActions } from '../spotify/actions'
import type { ReaderListItem } from './contracts'

export const tweetHref = (slug: string) => `/tweet/${encodeURIComponent(slug)}`

export const canEditPost = (principal: Principal | null, post: typeof CompiledPostResponse.Type) =>
  principal !== null &&
  (principal.role === 'admin' ||
    post.creators?.some((creator) => creator.id === principal.id) === true)

export const AuthorRow = <M>(
  h: Html.H<M>,
  post: typeof CompiledPostResponse.Type,
  showDate = true,
) =>
  h.header.class(showDate ? 'flex items-center gap-3' : 'tweet-byline').children(
    (post.creators ?? []).map((creator) =>
      h.a
        .attr('href', creator.username ? `/profile/${encodeURIComponent(creator.username)}` : '#')
        .class('flex items-center gap-3')
        .children(
          artwork(
            h,
            creator.image,
            `${creator.name}'s avatar`,
            '40px',
            false,
            'size-10 rounded-sm object-cover',
          ),
          h.span.children(
            creator.name,
            creator.username && h.span.class('tweet-handle').children(` @${creator.username}`),
          ),
        ),
    ),
    !showDate &&
      post.updatedAt > post.createdAt &&
      h.time
        .attr('datetime', post.updatedAt)
        .attr('title', new Date(post.updatedAt).toUTCString())
        .children(
          `Edited ${new Date(post.updatedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })}`,
        ),
    showDate &&
      h.time
        .attr('datetime', post.createdAt)
        .class('font-mono text-xs text-muted-foreground')
        .children(new Date(post.createdAt).toLocaleDateString('en-US', { timeZone: 'UTC' })),
  )

export const PostBody = <M>(h: Html.H<M>, post: typeof CompiledPostResponse.Type) =>
  post.richContent
    ? richContentView(h, post.richContent, { className: 'prose dark:prose-invert max-w-none' })
    : richContent(h, post.content ?? '', 'prose dark:prose-invert max-w-none')

export const PostTags = <M>(h: Html.H<M>, tags: ReadonlyArray<string> | null) =>
  h.div.class('flex flex-wrap gap-3').children(
    (tags ?? []).map((tag) =>
      h.a
        .attr('href', `/tags/${encodeURIComponent(tag)}`)
        .class('text-xs text-muted-foreground')
        .children(`#${tag}`),
    ),
  )

export const QuoteCard = <M>(h: Html.H<M>, post: MicroPostScreenPost) =>
  h.article.class('not-prose space-y-3 rounded-md border border-border p-3').children(
    h.div.class('flex flex-wrap items-center justify-between gap-x-3').children(
      AuthorRow(h, post, false),
      h.a
        .attrs({
          href: tweetHref(post.slug),
          'aria-label': 'View quoted tweet',
          title: 'View quoted tweet',
        })
        .class(
          'inline-flex min-h-11 items-center gap-2 text-xs text-muted-foreground no-underline hover:text-foreground',
        )
        .children(
          h.time.attr('datetime', post.createdAt).children(
            new Date(post.createdAt).toLocaleDateString('en-GB', {
              day: 'numeric',
              month: 'short',
              year: 'numeric',
              timeZone: 'UTC',
            }),
          ),
          glyph(h, 'externalLink', 'size-4'),
        ),
    ),
    post.richContent
      ? richContentView(h, {
          ...post.richContent,
          blocks: post.richContent.blocks.filter(
            (block) => !Predicate.isTagged(block, 'Unsupported'),
          ),
        })
      : richContent(
          h,
          (post.content ?? post.title ?? '')
            .replace(/::[a-z][\w-]*\{[^}]*\}/gi, '')
            .replace(/^:::\s*$/gm, '')
            .trim()
            .slice(0, 180),
        ),
  )

export const MusicCard = <M>(
  h: Html.H<M>,
  music: NonNullable<MicroPostScreenPost['music']>,
  identity: string | null,
  ownerId: string,
) =>
  h.section.class('not-prose rounded-md border border-border bg-muted/20').children(
    h.div
      .class('flex gap-4 p-4')
      .children(
        artwork(
          h,
          music.entity.coverImageUrl,
          music.entity.title,
          '128px',
          true,
          'size-24 object-cover sm:size-32',
        ),
        h.div.children(
          h.p.class('text-xs uppercase tracking-wider').children(music.entity.type),
          h.h2.class('text-lg font-bold').children(music.entity.title),
          h.p.children(music.entity.artistNames?.join(', ') ?? ''),
        ),
      ),
    music.links
      .filter((link) => link.platform === 'spotify' && spotifyEntityFromUrl(link.url) !== null)
      .map((link) =>
        h.div.class('grid').children(
          h.div
            .attr('aria-hidden', 'true')
            .class(
              'invisible col-start-1 row-start-1 space-y-2 border-t border-border/40 px-4 py-3',
            )
            .children(
              h.div
                .class('flex flex-wrap gap-2')
                .children(
                  h.span
                    .class('btn')
                    .children(glyph(h, 'play', 'size-5'), h.span.class('w-[15ch]')),
                  h.span
                    .class('btn')
                    .children(glyph(h, 'listPlus', 'size-5'), h.span.class('w-[16ch]')),
                ),
              h.p
                .class('text-xs text-muted-foreground')
                .children(
                  'Spotify Premium and an active Spotify device required. Audio plays in Spotify, not the mix player.',
                ),
            ),
          identity !== null &&
            h.div.class('col-start-1 row-start-1').children(
              SpotifyActions(h, {
                key: `${identity}:${ownerId}:${link.url}`,
                props: { url: link.url },
              }),
            ),
        ),
      ),
    music.links
      .filter((link) => link.platform === 'apple_music')
      .map((link) => AppleActions(h, { props: { url: link.url } })),
    h.div
      .class('flex flex-wrap gap-3 p-4')
      .children(
        music.links.map((link) =>
          h.a
            .attrs({ href: link.url, target: '_blank', rel: 'noopener noreferrer' })
            .class('btn')
            .children(link.platform),
        ),
      ),
  )

export const TweetBody = <M>(
  h: Html.H<M>,
  { post, quote }: MicroPostScreenResponse,
  identity: string | null,
) => [
  AuthorRow(h, post, false),
  post.title && h.h1.class('text-lg font-medium').children(post.title),
  PostBody(h, post),
  post.music && MusicCard(h, post.music, identity, post.id),
  quote && QuoteCard(h, quote),
  PostTags(h, post.tags),
]

const postActionsClass =
  'flex min-h-[calc(2.75rem+0.75rem+1px)] gap-4 border-t border-border/40 pt-3'

export const ReaderPreviewFooter = <M>(h: Html.H<M>) =>
  h.footer.attr('aria-hidden', 'true').class(postActionsClass)

export const ReaderPreviewReplies = <M>(h: Html.H<M>, signedIn: boolean, hasReplies: boolean) =>
  h.section
    .class('scroll-mt-4 space-y-4')
    .children(
      (signedIn || hasReplies) && h.h2.class('text-lg font-medium').children('Replies'),
      signedIn && h.div.attr('aria-hidden', 'true').class('min-h-40'),
    )

export const PostActions = <M>(
  h: Html.H<M>,
  post: typeof CompiledPostResponse.Type,
  principal: Principal | null,
  replies: number | null,
) =>
  h.footer.class(postActionsClass).children(
    canEditPost(principal, post) &&
      h.a
        .attr('href', `/new/tweet?edit=${encodeURIComponent(post.slug)}`)
        .class('btn btn-quiet')
        .children('Edit'),
    replies !== null &&
      !principal &&
      h.a
        .attrs({
          href: `/auth/sign-in?returnTo=${encodeURIComponent(tweetHref(post.slug))}`,
          'aria-label': 'Sign in to reply',
          title: 'Sign in to reply',
        })
        .class('btn min-h-11')
        .children(glyph(h, 'reply', 'size-5'), 'Reply'),
    replies !== null &&
      replies > 0 &&
      h.a
        .attr('href', '#replies')
        .class('btn btn-quiet')
        .children(`${replies} ${replies === 1 ? 'reply' : 'replies'}`),
  )

export const ReaderListCard = <M>(h: Html.H<M>, post: typeof ReaderListItem.Type) => {
  if ('createdAt' in post)
    return h.article
      .class('space-y-3 rounded-lg border border-border p-4')
      .children(
        AuthorRow(h, post),
        post.title && h.h2.children(post.title),
        PostBody(h, post),
        PostTags(h, post.tags),
        h.a.attr('href', tweetHref(post.slug)).class('btn').children('Read tweet'),
      )

  return h.article
    .class('space-y-3 rounded-lg border border-border p-4')
    .children(
      post.draft && h.p.attr('role', 'status').children('Draft'),
      post.title && h.h2.children(post.title),
      post.meta && h.p.class('text-xs text-muted-foreground').children(post.meta),
      post.richContent ? richContentView(h, post.richContent) : richContent(h, post.content),
      h.a.attr('href', post.href).class('btn').children('Read tweet'),
    )
}
