import { Command, Component, Router, Subscription, UiSchema } from '@effect/ui'
import { Html, HtmlSubscription } from '@effect/ui/html'
import type { RichContentDocument } from '@gbfm/rich-content/schema'
import {
  spotlightSteps,
  spotlightStructure,
  stepAt,
  stepPosition,
} from '@gbfm/rich-content/spotlight'
import { Effect, Schema, Stream } from 'effect'

import { ContentItem } from '../../domain/content-item'
import { applePlaylistLinks } from '../../domain/editorial/apple-playlist'
import { normalizeSpotlightProgress } from '../../domain/editorial/spotlight-location'
import { spotlightPresentation } from '../../domain/editorial/spotlight-presentation'
import { spotlightKeys } from '../../spotlight-keys'
import { readProgress, SpotlightProgress, writeProgress, withSeen } from '../../spotlight-progress'
import { richContent } from '../../ui/rich-content/fallback'
import { richContentView } from '../../ui/rich-content/render'
import { spotlightStart, spotlightView } from '../../ui/rich-content/spotlight'
import { Video } from '../../video'
import { AppleActions } from '../apple-music/actions'
import { ApplePlaylist } from '../apple-music/playlist'
import { hasCanvas, ListeningCanvas } from '../listening-canvas'
import { contentTrack, DraftBadge } from './cards'
import { liftTracklist } from './mix-document'
import { MixNotes } from './mix-notes'
import { annotateMix } from './mix-notes-document'
import { MixProgress, MixTracklist } from './mix-player'
import { PlaybackControls } from './playback-controls'
import { ContentMasthead, ContentMeta, DraftNotice, EmailUpdatesInvite } from './presentation'
import { SpotlightSpotify } from './spotify'
import { TracklistPlayer } from './tracklist-player'
import { VideoDialog } from './video-dialog'

export const ContentDetailPageProps = Schema.Struct({
  item: ContentItem,
  kind: Schema.String,
  url: Schema.String,
  principalId: Schema.optional(Schema.NullOr(Schema.String)),
  hasActions: Schema.optional(Schema.Boolean),
})

export const ContentDetailPageModel = Schema.Struct({
  at: Schema.NullOr(Schema.String),
  seen: Schema.Array(Schema.String),
  direction: Schema.Literals(['none', 'forward', 'backward']),
  video: Schema.NullOr(Video),
  interacted: Schema.Boolean,
})

export type ContentDetailPageModel = typeof ContentDetailPageModel.Type

export const ContentDetailPageMessage = UiSchema.TaggedEnum({
  SteppedSpotlight: { at: Schema.NullOr(Schema.String) },
  RequestedPreviousEntry: {},
  RequestedNextEntry: {},
  RestoredSpotlight: { progress: Schema.NullOr(SpotlightProgress) },
  OpenedVideo: { video: Video },
  RequestedCloseVideoDialog: {},
})

export type ContentDetailPageMessage = typeof ContentDetailPageMessage.Type

export class SyncSpotlightProgress extends Command.Service<SyncSpotlightProgress>()(
  'content/SyncSpotlightProgress',
  {
    args: { url: Schema.String, progress: SpotlightProgress },
    success: Component.Noop,
    mode: 'queue',
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Router.Router,
      (router) =>
        ({ url: held, progress }) =>
          Effect.gen(function* () {
            const location = router.location()
            const url = new URL(location.url, held)
            const expected = new URL(held)

            if (url.pathname !== expected.pathname || url.search !== expected.search)
              return Component.noop
            writeProgress(progress)

            if (progress.at === null) url.searchParams.delete('at')
            else url.searchParams.set('at', progress.at)

            if (url.search !== expected.search)
              yield* router.navigate(`${url.pathname}${url.search}${location.hash}`, {
                replace: true,
              })

            return Component.noop
          }),
    ),
  )
}

export class SaveSpotlightProgress extends Command.Service<SaveSpotlightProgress>()(
  'content/SaveSpotlightProgress',
  { args: { progress: SpotlightProgress }, success: Component.Noop, mode: 'queue' },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Router.Router,
      (router) =>
        ({ progress }) =>
          Effect.gen(function* () {
            const location = router.location()
            const url = new URL(location.url, window.location.href)

            if (url.pathname !== progress.path) return Component.noop
            writeProgress(progress)

            if (progress.at === null) url.searchParams.delete('at')
            else url.searchParams.set('at', progress.at)
            const stage = document.querySelector<HTMLElement>('.spotlight-stage')

            const active = document.activeElement

            // Cover actions and the reading rail unmount at the intro boundary. Restore
            // owned focus before that happens, but keep stable reading controls focused.
            if (
              active === document.body ||
              (progress.at === null && active?.closest('.spotlight-rail')) ||
              (progress.at !== null && active?.closest('.spotlight-intro-actions'))
            )
              stage?.focus({ preventScroll: true })

            if (stage && getComputedStyle(stage).overflowY === 'auto') {
              stage.scrollTo({ top: 0, behavior: 'instant' })
            } else {
              document.querySelector('.content-detail')?.scrollIntoView({ block: 'start' })
            }

            yield* router.navigate(`${url.pathname}${url.search}${location.hash}`, {
              replace: true,
            })

            return Component.noop
          }),
    ),
  )
}

const stepsOf = (document: RichContentDocument) =>
  spotlightSteps(spotlightStructure(spotlightPresentation(document.blocks).blocks))

const spotlightDocument = (props: typeof ContentDetailPageProps.Type) => {
  const document = props.item.richContent

  if (props.kind !== 'editorial' || !document) return null

  const requested = new URL(props.url).searchParams.get('layout')

  if (requested === 'text') return null

  const preview = import.meta.env.DEV && requested === 'spotlight'

  return document.layout === 'spotlight' || preview ? document : null
}

const canvasOf = (props: typeof ContentDetailPageProps.Type) => {
  if (props.kind !== 'editorial') return null

  const requested = new URL(props.url).searchParams.get('layout')
  const canvas = props.item.richContent?.canvas

  if (import.meta.env.DEV && requested === 'boneless')
    return { name: requested, mediaBase: '/canvas-media' }

  return canvas && hasCanvas(canvas) && requested !== 'text'
    ? {
        name: canvas,
        mediaBase: `/api/content/posts/${encodeURIComponent(props.item.slug)}/canvas`,
      }
    : null
}

export const ContentDetailPageNoDeps = Html.component({
  name: 'ContentDetailPage',
  props: ContentDetailPageProps,
  model: ContentDetailPageModel,
  message: ContentDetailPageMessage,
  slots: ['actions'],
  restore: (model): ContentDetailPageModel => ({ ...model, video: null, direction: 'none' }),
}).make({
  init: ($) => {
    const document = spotlightDocument($.props)
    const at = new URL($.props.url).searchParams.get('at')

    const progress = document
      ? normalizeSpotlightProgress(document, {
          path: new URL($.props.url).pathname,
          at,
          seen: [],
        })
      : { at: null, seen: [] }

    return {
      at: progress.at,
      seen: progress.seen,
      direction: 'none',
      video: null,
      interacted: false,
    }
  },
  subscriptions: ($) =>
    spotlightDocument($.props)
      ? [
          $.model.video !== null &&
            HtmlSubscription.onDocument(
              'keydown',
              ({ key, composing }) =>
                key === 'Escape' && !composing
                  ? ContentDetailPageMessage.RequestedCloseVideoDialog()
                  : undefined,
              { capture: true, preventDefault: true },
            ),
          Subscription.make('RestoreSpotlight', [new URL($.props.url).pathname], () =>
            Stream.sync(() =>
              ContentDetailPageMessage.RestoredSpotlight({
                progress: readProgress(new URL($.props.url).pathname),
              }),
            ),
          ),
          Subscription.make('SpotlightKeyboard', [], () =>
            spotlightKeys<ContentDetailPageMessage>({
              previous: () => ContentDetailPageMessage.RequestedPreviousEntry(),
              next: () => ContentDetailPageMessage.RequestedNextEntry(),
            }),
          ),
        ]
      : [],
  update: ($, message) => {
    const document = spotlightDocument($.props)

    const step = (at: string | null) => {
      if (!document) return $.model

      const normalized = normalizeSpotlightProgress(document, {
        path: new URL($.props.url).pathname,
        at,
        seen: $.model.seen,
      })

      const steps = stepsOf(document)

      const offset = stepAt(steps, normalized.at) - stepAt(steps, $.model.at)
      let direction: ContentDetailPageModel['direction'] = 'none'

      if (offset > 0) direction = 'forward'

      if (offset < 0) direction = 'backward'

      const position = normalized.at ?? 'intro'

      const seen = normalized.seen.includes(position)
        ? normalized.seen
        : [...normalized.seen, position]

      const next = $.evolve({ at: normalized.at, seen, direction, interacted: true }).run(
        SaveSpotlightProgress.make({
          progress: { path: new URL($.props.url).pathname, at: normalized.at, seen },
        }),
      )

      return ($.model.at === null) === (normalized.at === null)
        ? next
        : next.viewTransition([normalized.at === null ? 'spotlight-close' : 'spotlight-open'])
    }

    const relativeStep = (delta: number) => {
      if (!document) return $.model
      const steps = stepsOf(document)
      const index = Math.max(0, Math.min(steps.length - 1, stepAt(steps, $.model.at) + delta))
      const target = steps[index]

      return step(target ? stepPosition(target) : null)
    }

    return ContentDetailPageMessage.match(message, {
      SteppedSpotlight: ({ at }) => step(at),
      RequestedPreviousEntry: () => relativeStep(-1),
      RequestedNextEntry: () => relativeStep(1),
      RestoredSpotlight: ({ progress }) => {
        if (!document || $.model.interacted) return $.model
        const url = new URL($.props.url)

        if (progress && progress.path !== url.pathname) return $.model
        const at = url.searchParams.has('at') ? url.searchParams.get('at') : (progress?.at ?? null)

        const normalized = normalizeSpotlightProgress(
          document,
          withSeen(progress, url.pathname, at),
        )

        const seen = withSeen(normalized, normalized.path, normalized.at).seen

        return $.evolve({ at: normalized.at, seen }).run(
          SyncSpotlightProgress.make({
            url: $.props.url,
            progress: { ...normalized, seen },
          }),
        )
      },
      OpenedVideo: ({ video }) => $.evolve({ video }),
      RequestedCloseVideoDialog: () => $.evolve({ video: null }),
    })
  },
  view: (h, model) => {
    const { item, kind } = h.props
    const spotlight = spotlightDocument(h.props)
    const showMasthead = !spotlight || model.at === null
    const presentation = spotlight ? spotlightPresentation(spotlight.blocks) : null
    const track = contentTrack(item)

    const lifted =
      kind === 'mixes' && track && !spotlight && item.richContent
        ? liftTracklist(item.richContent)
        : null

    const sections =
      kind === 'mixes' && track && !spotlight && item.richContent
        ? annotateMix(item.richContent.blocks, (lifted ?? item.richContent).blocks)
        : null

    const writeup = item.richContent
      ? richContentView(
          h,
          lifted ?? item.richContent,
          track
            ? {
                tracklist: (block) =>
                  TracklistPlayer(h, { props: { track, tracks: block.tracks } }),
              }
            : {},
        )
      : richContent(h, item.content)

    const body =
      sections && track ? MixNotes(h, { props: { track, sections: [...sections] } }) : writeup

    const actions =
      showMasthead &&
      (track !== null || h.props.hasActions) &&
      h.div
        .class(`flex items-center gap-2 ${kind === 'mixes' ? 'mt-6' : 'mt-8'}`)
        .children(
          track && PlaybackControls(h, { props: { track, enqueue: true } }),
          h.slots.actions,
        )

    const canvas = canvasOf(h.props)
    const availableCanvas = h.props.item.richContent?.canvas

    const canExploreCanvas =
      kind === 'editorial' && availableCanvas !== undefined && hasCanvas(availableCanvas)

    const textUrl = new URL(h.props.url)
    textUrl.searchParams.set('layout', 'text')
    const mapUrl = new URL(h.props.url)
    mapUrl.searchParams.delete('layout')

    if (canvas)
      return h.article.class('content-detail canvas-detail').children(
        ListeningCanvas(h, { key: canvas.name, props: canvas }),
        h.nav
          .class('canvas-chrome')
          .attr('aria-label', 'Listening map navigation')
          .children(
            h.a.attr('href', '/').children('goosebumps.fm'),
            h.a.attr('href', '/editorial').children('← Editorial'),
            item.draft && DraftBadge(h),
            h.a.attr('href', `${textUrl.pathname}${textUrl.search}`).children('Read as text'),
            h.slots.actions,
          ),
        h
          .el('noscript')
          .children(
            h.div
              .class('canvas-fallback')
              .children(
                h.div
                  .class('mx-auto max-w-prose px-4 pb-8 pt-20')
                  .children(
                    ContentMasthead(h, item, kind, null),
                    h.div.class('mt-8').children(writeup),
                  ),
              ),
          ),
      )

    return h.article
      .class(
        spotlight
          ? 'content-detail spotlight-detail mx-auto px-4 pb-32 pt-6'
          : lifted
            ? 'content-detail mix-detail mx-auto max-w-6xl px-4 pb-32 pt-6 lg:pb-0'
            : 'content-detail mx-auto max-w-5xl px-4 pb-32 pt-6',
      )
      .children(
        canExploreCanvas &&
          h.a
            .attr('href', `${mapUrl.pathname}${mapUrl.search}`)
            .class('inline-flex min-h-11 items-center underline underline-offset-4')
            .children('Explore map'),
        h.div.class(lifted ? 'mix-main' : 'contents').children(
          kind === 'editorial' && item.draft && DraftNotice(h, item.slug),
          showMasthead &&
            ContentMasthead(
              h,
              item,
              kind,
              presentation?.banner ?? null,
              spotlight
                ? spotlightStart(h, spotlight, {
                    onStep: (at) => ContentDetailPageMessage.SteppedSpotlight({ at }),
                    onboarding: h.div.class('space-y-3').children(
                      SpotlightSpotify(h, {
                        key: `${h.props.principalId ?? 'anonymous'}:onboarding`,
                        props: {
                          url: 'spotify:onboarding',
                          identity: h.props.principalId ?? 'anonymous',
                          onboarding: true,
                        },
                      }),
                      AppleActions(h, { props: { url: '', onboarding: true } }),
                    ),
                  })
                : undefined,
              kind === 'mixes' && actions ? actions : undefined,
            ),
          kind !== 'mixes' && actions,
          lifted && track && MixProgress(h, { props: { track } }),
          showMasthead &&
            !spotlight &&
            item.description &&
            h.p
              .class('mt-6 max-w-prose text-base leading-relaxed text-foreground/80')
              .children(item.description),
          showMasthead && !spotlight && ContentMeta(h, item),
          h.div
            .key('content-body')
            .class(spotlight ? 'spotlight-body mt-4' : 'mt-10 max-w-prose')
            .children(
              spotlight
                ? spotlightView(h, spotlight, {
                    at: model.at,
                    seen: model.seen,
                    cover: item.imageUrl,
                    direction: model.direction,
                    onStep: (at) => ContentDetailPageMessage.SteppedSpotlight({ at }),
                    onVideo: (video) => ContentDetailPageMessage.OpenedVideo({ video }),
                    musicActions: (music) => {
                      const spotify = music.links.find((link) => link.platform === 'spotify')

                      const apple = music.links.find((link) => link.platform === 'apple_music')

                      return h.div.class('space-y-2').children(
                        spotify
                          ? SpotlightSpotify(h, {
                              key: `${h.props.principalId ?? 'anonymous'}:${music.canonicalUrl}`,
                              props: {
                                url: spotify.url,
                                identity: h.props.principalId ?? 'anonymous',
                                onboarding: false,
                              },
                            })
                          : h.text(''),
                        apple && AppleActions(h, { props: { url: apple.url } }),
                      )
                    },
                  })
                : body,
              spotlight && h.el('noscript').children(richContentView(h, spotlight)),
            ),
          spotlight &&
            model.at === 'end' &&
            h.div.class('spotlight-filed').children(ContentMeta(h, item)),
          spotlight &&
            model.at === 'end' &&
            ApplePlaylist(h, {
              key: item.id,
              props: { exportId: item.id, name: item.title, urls: applePlaylistLinks(spotlight) },
            }),
          (!spotlight || model.at === 'end') &&
            (kind === 'mixes' || kind === 'editorial') &&
            EmailUpdatesInvite(h),
        ),
        lifted && track && MixTracklist(h, { props: { track } }),
        VideoDialog(h, model.video, () => ContentDetailPageMessage.RequestedCloseVideoDialog()),
      )
  },
})

export const ContentDetailPage = ContentDetailPageNoDeps.pipe(
  Component.provide(SaveSpotlightProgress.layer),
  Component.provide(SyncSpotlightProgress.layer),
)
