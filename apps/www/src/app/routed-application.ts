import { Command, Component, Head, Router, Subscription, UiSchema } from '@effect/ui'
import { Html, HtmlHead } from '@effect/ui/html'
import { MicroPostScreenResponse } from '@gbfm/api/post'
import { JourneyOutcome } from '@gbfm/observability'
import { makeStaticSiteMetadata, SiteMetadata } from '@gbfm/site-metadata'
import { Effect, Layer, Option, Redacted, Schema, Stream } from 'effect'
import * as AsyncResult from 'effect/reactivity/AsyncResult'

import { PageDocument } from '../domain/page'
import { Principal } from '../domain/principal'
import { AppleProvider, appleCommandsLayer } from '../features/apple-music/provider'
import { AppleStatus } from '../features/apple-music/status'
import { MediaPreviewBoundary } from '../features/media-preview/mount'
import { StationNavigation } from '../features/navigation/station-navigation'
import { PlayerProvider } from '../features/player/provider'
import { PersistentPlayer } from '../features/player/view'
import { membershipCommandsLayer, MembershipProvider } from '../features/public-actions/provider'
import {
  QuoteCard,
  ReaderPreviewFooter,
  ReaderPreviewReplies,
  TweetBody,
} from '../features/reader/cards'
import { ReadingDisplay } from '../features/reader/contracts'
import { concreteSlug, isEntry, parseCheckpoint } from '../features/reader/location'
import { ReaderPreviewHeader } from '../features/reader/navigation'
import { SearchDialog } from '../features/search/dialog'
import { SpotifyProviderMessage } from '../features/spotify/domain'
import { spotifyCommandsLayer, SpotifyProvider } from '../features/spotify/provider'
import { SpotifyToast } from '../features/spotify/toast'
import { parseRoute, Route as PageRoute } from '../route'
import { editorialDetailSkeleton, pageSkeleton } from '../ui/page-skeleton'
import { siteHead } from './head'
import { navigationCompleted, navigationStarted } from './navigation-events'
import { PageContent, ReaderContent } from './page-content'
import {
  GetPage,
  PageIdentity,
  pageIdentityForNavigation,
  pageQueryArgs,
  type PageQueryError,
} from './page-query'
import {
  PublicReaderScreen,
  PublicReaderScreenArgs,
  publicReaderScreenLayer,
} from './public-reader-screen'
import {
  ReaderHistoryEntry,
  forgetReader,
  publicTweet,
  readerHistoryEntry,
  rememberReader,
} from './reader-history'
import { ReaderNeighbourPrefetch, readerNeighbourPageArgs } from './reader-prefetch'
import {
  AppRoute,
  isPageUrl,
  isPrivatePageUrl,
  routeFromUrl,
  routeSubscription,
  routeUrl,
} from './route'

export const AppBootstrap = Schema.Struct({
  url: Schema.URL,
  metadata: SiteMetadata,
  identity: PageIdentity,
  realm: Schema.NonEmptyString,
})

export type AppBootstrap = typeof AppBootstrap.Type

const NavigationAction = Schema.Literals(['initial', 'push', 'replace', 'pop'])

const ReaderNavigationReceipt = Schema.Struct({
  url: Schema.String,
  navigationId: Schema.Number,
  identity: Schema.String,
})

const CreatorLease = Schema.Struct({
  realm: Schema.String,
  url: Schema.String,
  ownerId: Schema.String,
  editorEpoch: Schema.Number,
  verificationEpoch: Schema.Number,
  navigationId: Schema.Number,
})

type CreatorLease = typeof CreatorLease.Type

export const RoutedApplicationModel = Schema.Struct({
  route: AppRoute,
  identity: PageIdentity,
  pending: Schema.Boolean,
  searchOpen: Schema.Boolean,
  navigationId: Schema.Number,
  navigationAction: Schema.NullOr(NavigationAction),
  readerPath: Schema.NullOr(Schema.String),
  readerEpoch: Schema.Number,
  spotlightPath: Schema.NullOr(Schema.String),
  spotlightDocumentPath: Schema.NullOr(Schema.String),
  readerPrincipalId: Schema.NullOr(Schema.String),
  spotifyIdentity: Schema.String,
  membershipPrincipalId: Schema.NullOr(Schema.String),
  membershipPrincipalKnown: Schema.Boolean,
  shellPrincipal: Schema.NullOr(Principal),
  shellPrincipalKnown: Schema.Boolean,
  retainedPublicPath: Schema.NullOr(Schema.String),
  retainedPublicEpoch: Schema.Number,
  retainedPublicRealm: Schema.NullOr(Schema.String),
  readerNavigationPending: Schema.Boolean,
  previewBackDirection: Schema.NullOr(Schema.Literals(['older', 'newer'])),
  outgoingPublic: Schema.NullOr(MicroPostScreenResponse),
  readerHistory: Schema.Array(ReaderHistoryEntry),
  acceptedReaderNavigation: Schema.NullOr(ReaderNavigationReceipt),
  creatorLease: Schema.NullOr(CreatorLease),
})

export type RoutedApplicationModel = typeof RoutedApplicationModel.Type

export const RoutedApplicationMessage = UiSchema.TaggedEnum({
  ChangedRoute: { route: AppRoute },
  ChangedPage: {},
  RequestedSearchNavigation: {},
  RequestedCloseSearch: {},
  ChangedAuthentication: {},
  ClickedRetryPage: {},
  RequestedCreatorRefresh: { lease: CreatorLease },
  ObservedRouteLocation: {
    held: AppRoute,
    navigationId: Schema.Number,
    action: NavigationAction,
  },
})

export class ReadRouteLocation extends Command.Service<ReadRouteLocation>()(
  'app/ReadRouteLocation',
  {
    args: { held: AppRoute, navigationId: Schema.Number },
    success: RoutedApplicationMessage.cases.ObservedRouteLocation,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Router.Router,
      (router) =>
        ({ held, navigationId }) =>
          Effect.sync(() =>
            RoutedApplicationMessage.ObservedRouteLocation({
              held,
              navigationId,
              action: router.location().action,
            }),
          ),
    ),
  )
}

export class ReportNavigation extends Command.Service<ReportNavigation>()('app/ReportNavigation', {
  args: {
    phase: Schema.Literals(['started', 'completed']),
    outcome: Schema.optional(JourneyOutcome),
  },
  success: Schema.Void,
  mode: 'queue',
}) {
  static readonly layer = this.toLayer(({ phase, outcome }) =>
    Effect.sync(() => {
      if (phase === 'started') navigationStarted()
      else navigationCompleted(outcome)
    }),
  )
}

export class InvalidatePages extends Command.Service<InvalidatePages>()('app/InvalidatePages', {
  args: {},
  success: Schema.Void,
  invalidates: () => [GetPage],
}) {
  static readonly layer = this.toLayer(() => Effect.void)
}

export class FollowPageLocation extends Command.Service<FollowPageLocation>()(
  'app/FollowPageLocation',
  {
    args: { held: AppRoute, url: Schema.Redacted(Schema.URL), replace: Schema.Boolean },
    success: Router.PatchOutcome,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(Router.Router, (router) => ({ held, url: redacted, replace }) => {
      if (router.location().url !== AppRoute.print(held)) return Effect.succeed('stale')

      const url = Redacted.value(redacted)

      if (!isPageUrl(url)) return router.load(url.href)

      return router.navigate(`${url.pathname}${url.search}${url.hash}`, { replace })
    }),
  )
}

export const currentPageDocument = (
  result: AsyncResult.AsyncResult<PageDocument, PageQueryError>,
): PageDocument | undefined =>
  AsyncResult.isSuccess(result) && !result.waiting ? result.value : undefined

const pathOf = (url: URL) => `${url.pathname}${url.search}`

const refreshingTweet = (
  result: AsyncResult.AsyncResult<PageDocument, PageQueryError>,
  url: URL,
) => {
  if (AsyncResult.isFailure(result)) {
    const error = Option.getOrUndefined(AsyncResult.error(result))

    if (!error || error.reason !== 'transport' || (error.status !== 0 && error.status < 500))
      return null
  } else if (!result.waiting) return null

  return publicTweet(Option.getOrUndefined(AsyncResult.value(result)), url)
}

const readerKey = (realm: string, principalId: string | null) =>
  `${realm}:reader:${principalId === null ? 'anonymous' : `principal:${encodeURIComponent(principalId)}`}`

const dashboardContentKey = (realm: string, principalId: string | null, url: URL) =>
  principalId !== null && PageRoute.guards.Dashboard(parseRoute(url.pathname))
    ? `${realm}:dashboard:${encodeURIComponent(principalId)}:${pathOf(url)}`
    : null

const creatorLeaseForPage = (
  page: PageDocument | undefined | null,
  url: URL,
  realm: string,
  epoch: number,
  navigationId: number,
  previous: CreatorLease | null,
): CreatorLease | null => {
  if (
    !page ||
    page.status !== 200 ||
    page.failure !== null ||
    page.principalKnown !== true ||
    !page.principal ||
    page.url !== url.href ||
    !PageRoute.guards.Composer(parseRoute(url.pathname))
  )
    return null

  const same =
    previous?.realm === realm &&
    previous.url === url.href &&
    previous.ownerId === page.principal.id &&
    previous.verificationEpoch === epoch &&
    previous.navigationId === navigationId

  return {
    realm,
    url: url.href,
    ownerId: page.principal.id,
    editorEpoch: same ? previous.editorEpoch : epoch,
    verificationEpoch: epoch,
    navigationId,
  }
}

const creatorLeaseKey = (lease: CreatorLease) =>
  `${lease.realm}:creator:${encodeURIComponent(lease.ownerId)}:${encodeURIComponent(lease.url)}:${lease.editorEpoch}`

const sameCreatorLease = (first: CreatorLease | null, second: CreatorLease) =>
  first !== null &&
  creatorLeaseKey(first) === creatorLeaseKey(second) &&
  first.verificationEpoch === second.verificationEpoch &&
  first.navigationId === second.navigationId

const retainedCreatorKey = (props: {
  readonly realm: string
  readonly url: URL
  readonly epoch: number
  readonly navigationId: number
  readonly page: PageDocument | null
  readonly creatorLease: CreatorLease | null
  readonly creatorVerificationPending: boolean
}) => {
  const fresh = creatorLeaseForPage(
    props.page,
    props.url,
    props.realm,
    props.epoch,
    props.navigationId,
    props.creatorLease,
  )

  if (fresh) return creatorLeaseKey(fresh)
  const lease = props.creatorLease

  return props.page === null &&
    props.creatorVerificationPending &&
    lease?.realm === props.realm &&
    lease.url === props.url.href &&
    lease.verificationEpoch === props.epoch &&
    lease.navigationId === props.navigationId
    ? creatorLeaseKey(lease)
    : null
}

export const isReaderPageDocument = (page: PageDocument) => {
  const url = URL.parse(page.url)

  if (url === null) return false

  const route = parseRoute(url.pathname)

  return (
    ((PageRoute.guards.Listing(route) || PageRoute.guards.Detail(route)) &&
      route.kind === 'tweets') ||
    url.pathname === '/tweet'
  )
}

export const isPublicReaderDocument = (page: PageDocument) =>
  isReaderPageDocument(page) && isPublicPageDocument(page)

export const isPublicPageDocument = (page: PageDocument) => {
  const url = URL.parse(page.url)

  return (
    url !== null &&
    !isPrivatePageUrl(url) &&
    page.principal === null &&
    page.principalKnown !== false &&
    page.dashboard === null &&
    (page.listening === null || page.listening === undefined) &&
    page.status === 200 &&
    page.failure === null &&
    !page.items.some((item) => item.draft) &&
    !page.shows?.shows.some((show) => show.draft) &&
    !page.shows?.episodes?.data.some((episode) => episode.draft) &&
    !page.tweet?.post.draft &&
    !page.tweet?.root.draft &&
    !page.tweet?.quote?.draft &&
    !page.tweet?.replies.some((reply) => reply.draft)
  )
}

export const visiblePageDocument = (
  result: AsyncResult.AsyncResult<PageDocument, PageQueryError>,
  url: URL,
  identity: PageIdentity,
  retained?: {
    readonly page: PageDocument | null
    readonly realm: string | null
    readonly currentRealm: string
  },
): PageDocument | undefined => {
  const current = currentPageDocument(result)

  if (current) {
    if (current.status === 401) return undefined
    const currentUrl = URL.parse(current.url)

    if (
      currentUrl &&
      PageRoute.guards.Composer(parseRoute(currentUrl.pathname)) &&
      current.principalKnown !== true
    )
      return undefined

    return current
  }

  if (!identity.known || identity.principalId !== null || isPrivatePageUrl(url)) return undefined

  if (AsyncResult.isFailure(result)) {
    const error = Option.getOrUndefined(AsyncResult.error(result))

    if (
      error?.reason === 'identity' ||
      error?.reason === 'origin' ||
      error?.reason === 'redirect' ||
      (error !== undefined && error.status >= 400 && error.status < 500 && error.status !== 429)
    )
      return undefined
  }

  const previous =
    Option.getOrUndefined(AsyncResult.value(result)) ??
    (retained?.realm === retained?.currentRealm ? (retained?.page ?? undefined) : undefined)

  if (!previous || previous.principalKnown !== true || !isPublicPageDocument(previous))
    return undefined
  const previousUrl = URL.parse(previous.url, url)

  const failedEntryDestination =
    AsyncResult.isFailure(result) &&
    !result.waiting &&
    Option.getOrUndefined(AsyncResult.error(result))?.reason === 'transport' &&
    previousUrl !== null &&
    isEntry(previousUrl) &&
    previous.tweet === null &&
    concreteSlug(url) !== null

  if (failedEntryDestination) return undefined

  return previousUrl?.origin === url.origin &&
    (pathOf(previousUrl) === pathOf(url) ||
      (previous === retained?.page &&
        retained.realm === retained.currentRealm &&
        previous.principalKnown))
    ? previous
    : undefined
}

export const retainedSpotlightDocument = (
  page: PageDocument | undefined,
  url: URL,
  identity: PageIdentity,
): PageDocument | undefined => {
  if (!page || !identity.known || identity.principalId !== null || !isPublicPageDocument(page))
    return undefined
  const previous = URL.parse(page.url)

  if (!previous || previous.origin !== url.origin || previous.pathname !== url.pathname)
    return undefined
  const route = parseRoute(url.pathname)

  if (
    !PageRoute.guards.Detail(route) ||
    route.kind !== 'editorial' ||
    !page.items.some((item) => item.richContent?.layout === 'spotlight')
  )
    return undefined
  const next = new URL(url)
  previous.searchParams.delete('at')
  next.searchParams.delete('at')

  return previous.search === next.search ? page : undefined
}

const retainedPublicSnapshot = (
  result: AsyncResult.AsyncResult<PageDocument, PageQueryError>,
  path: string | null,
  origin: URL,
  identity: PageIdentity,
) => (path === null ? null : (visiblePageDocument(result, new URL(path, origin), identity) ?? null))

export const failedReaderPushReturn = (
  page: PageDocument | undefined,
  url: URL,
  identity: PageIdentity,
  action: typeof NavigationAction.Type | null,
  error: PageQueryError | undefined,
): URL | undefined => {
  if (
    action !== 'push' ||
    !error ||
    error.reason !== 'transport' ||
    !identity.known ||
    identity.principalId !== null ||
    !page ||
    !isPublicReaderDocument(page) ||
    !page.tweet
  )
    return undefined
  const source = URL.parse(page.url)
  const target = parseRoute(url.pathname)

  if (
    !source ||
    source.origin !== url.origin ||
    source.href === url.href ||
    !PageRoute.guards.Detail(target) ||
    target.kind !== 'tweets' ||
    parseCheckpoint(target.slug) === null ||
    ![page.neighbours?.newer, page.neighbours?.older].some((slug) => slug === target.slug)
  )
    return undefined

  return source
}

const sameSpotlightPositionPath = (previous: URL, next: URL) => {
  const before = new URL(previous)
  const after = new URL(next)
  before.searchParams.delete('at')
  after.searchParams.delete('at')

  return (
    before.origin === after.origin &&
    before.pathname === after.pathname &&
    before.search === after.search
  )
}

const loadedSpotlightPath = (page: PageDocument | undefined, requested: URL): string | null => {
  if (!page || page.status !== 200 || page.failure !== null || page.principalKnown === false)
    return null
  const loaded = URL.parse(page.url, requested)
  const route = parseRoute(requested.pathname)

  if (
    !loaded ||
    loaded.origin !== requested.origin ||
    pathOf(loaded) !== pathOf(requested) ||
    !PageRoute.guards.Detail(route) ||
    route.kind !== 'editorial' ||
    !page.items.some((item) => item.richContent?.layout === 'spotlight')
  )
    return null

  return pathOf(loaded)
}

const pageDocumentUrl = (
  model: Pick<RoutedApplicationModel, 'route' | 'spotlightDocumentPath'>,
  origin: URL,
): URL => {
  const url = routeUrl(model.route, origin)

  if (model.spotlightDocumentPath === null) return url
  const document = new URL(model.spotlightDocumentPath, origin)

  return sameSpotlightPositionPath(document, url) ? document : url
}

const verifiedShell = (
  page: PageDocument | undefined,
): { readonly principal: Principal | null } | undefined =>
  page && page.status !== 401 && page.principalKnown !== false
    ? { principal: page.principal }
    : undefined

const nextIdentity = (identity: PageIdentity): PageIdentity => ({
  principalId: null,
  known: false,
  epoch: identity.epoch + 1,
})

const startedNavigation = () => ReportNavigation.make({ phase: 'started' }).pipe(Command.asNoop)

const completedNavigation = (outcome: typeof JourneyOutcome.Type = 'succeeded') =>
  ReportNavigation.make({ phase: 'completed', outcome }).pipe(Command.asNoop)

const RoutedChromeMessage = UiSchema.TaggedEnum({
  ChangedReadingDisplay: ReadingDisplay.fields,
  ClearedReadingDisplay: {},
  RequestedSearchStationNavigation: {},
  RequestedOpenSearchDialog: {},
  RequestedCloseSearchDialog: {},
  RequestedRefreshPageContent: {},
  ObservedReaderNavigation: {},
  RequestedCreatorRefresh: { lease: CreatorLease },
  ObservedCreatorDocument: {},
})

const RoutedChromeEvents = UiSchema.TaggedEnum({
  RequestedSearch: {},
  RequestedCloseSearch: {},
  RequestedRefresh: {},
  RequestedCreatorRefresh: { lease: CreatorLease },
})

const RoutedChrome = Html.component({
  name: 'RoutedChrome',
  props: Schema.Struct({
    url: Schema.URL,
    realm: Schema.String,
    epoch: Schema.Number,
    page: Schema.NullOr(PageDocument),
    reader: Schema.NullOr(PageDocument),
    readerUrl: Schema.NullOr(Schema.URL),
    readerPrincipalId: Schema.NullOr(Schema.String),
    dashboardPrincipalId: Schema.NullOr(Schema.String),
    readerActive: Schema.Boolean,
    readerPending: Schema.Boolean,
    preview: Schema.NullOr(MicroPostScreenResponse),
    previewNeighbours: Schema.NullOr(
      Schema.Struct({
        older: Schema.NullOr(Schema.String),
        newer: Schema.NullOr(Schema.String),
      }),
    ),
    refreshing: Schema.Boolean,
    spotlightPending: Schema.Boolean,
    readerPrefetchPages: Schema.Array(PublicReaderScreenArgs),
    navigationId: Schema.Number,
    navigationAction: Schema.NullOr(NavigationAction),
    pending: Schema.Boolean,
    failed: Schema.Boolean,
    readerError: Schema.Boolean,
    acceptedReaderNavigation: Schema.NullOr(ReaderNavigationReceipt),
    creatorLease: Schema.NullOr(CreatorLease),
    creatorVerificationPending: Schema.Boolean,
    searchOpen: Schema.Boolean,
    shellPrincipal: Schema.NullOr(Principal),
    shellPrincipalKnown: Schema.Boolean,
  }),
  model: Schema.Struct({
    readingDisplay: Schema.NullOr(ReadingDisplay),
    observedReaderNavigation: Schema.NullOr(ReaderNavigationReceipt),
    creatorKey: Schema.NullOr(Schema.String),
  }),
  message: RoutedChromeMessage,
  events: RoutedChromeEvents,
  restore: false,
}).make({
  init: ({ props }) => ({
    readingDisplay: null,
    observedReaderNavigation: props.acceptedReaderNavigation,
    creatorKey: retainedCreatorKey(props),
  }),
  subscriptions: ({ model, props }) => [
    model.readingDisplay &&
      model.readingDisplay.identity !== (props.readerPrincipalId ?? 'anonymous') &&
      Subscription.make(
        'clearReadingDisplay',
        Stream.succeed(RoutedChromeMessage.ClearedReadingDisplay()),
      ),
    retainedCreatorKey(props) !== model.creatorKey &&
      Subscription.make('creatorDocument', [retainedCreatorKey(props)], () =>
        Stream.succeed(RoutedChromeMessage.ObservedCreatorDocument()),
      ),
    props.acceptedReaderNavigation &&
      props.acceptedReaderNavigation.navigationId !==
        model.observedReaderNavigation?.navigationId &&
      props.acceptedReaderNavigation.navigationId === props.navigationId &&
      props.acceptedReaderNavigation.url === props.url.href &&
      !props.pending &&
      Subscription.make(
        'acceptedReaderNavigation',
        [
          props.acceptedReaderNavigation.navigationId,
          props.acceptedReaderNavigation.url,
          props.acceptedReaderNavigation.identity,
        ],
        () => Stream.succeed(RoutedChromeMessage.ObservedReaderNavigation()),
      ),
  ],
  update: {
    ClearedReadingDisplay: ($) => $.evolve({ readingDisplay: null }),
    ChangedReadingDisplay: ($, display) =>
      display.identity === ($.props.readerPrincipalId ?? 'anonymous')
        ? $.evolve({ readingDisplay: display })
        : $.model,
    ObservedCreatorDocument: ($) => $.evolve({ creatorKey: retainedCreatorKey($.props) }),
    RequestedSearchStationNavigation: ($) => $.emit(RoutedChromeEvents.RequestedSearch()),
    RequestedOpenSearchDialog: ($) => $.emit(RoutedChromeEvents.RequestedSearch()),
    RequestedCloseSearchDialog: ($) => $.emit(RoutedChromeEvents.RequestedCloseSearch()),
    RequestedRefreshPageContent: ($) => $.emit(RoutedChromeEvents.RequestedRefresh()),
    RequestedCreatorRefresh: ($, { lease }) =>
      $.props.pending ||
      retainedCreatorKey($.props) !== creatorLeaseKey(lease) ||
      !sameCreatorLease($.props.creatorLease, lease)
        ? $.model
        : $.emit(RoutedChromeEvents.RequestedCreatorRefresh({ lease })),
    ObservedReaderNavigation: ($) =>
      !$.props.acceptedReaderNavigation ||
      $.props.pending ||
      $.props.acceptedReaderNavigation.navigationId !== $.props.navigationId ||
      $.props.acceptedReaderNavigation.url !== $.props.url.href ||
      $.props.acceptedReaderNavigation.identity !== ($.props.page?.principal?.id ?? 'anonymous') ||
      $.props.acceptedReaderNavigation.navigationId ===
        $.model.observedReaderNavigation?.navigationId
        ? $.model
        : $.evolve({ observedReaderNavigation: $.props.acceptedReaderNavigation }).send(
            SpotifyProvider,
            SpotifyProviderMessage.RequestedRefreshStatus(),
          ),
  },
  view: (h, model) => {
    const { page, reader, readerUrl, url } = h.props
    const principal = page?.principal ?? null
    const principalKnown = page ? (page.principalKnown ?? true) : false

    const retainedDashboardKey = dashboardContentKey(
      h.props.realm,
      h.props.dashboardPrincipalId,
      url,
    )

    const creatorKey = retainedCreatorKey(h.props)

    const creatorContent = () =>
      h.keepAlive(
        ({ key, props, model }) => key === retainedCreatorKey(props) && key === model.creatorKey,
        (s) => {
          const lease = creatorLeaseForPage(
            page,
            url,
            h.props.realm,
            h.props.epoch,
            h.props.navigationId,
            h.props.creatorLease,
          )

          if (
            !page ||
            !lease ||
            h.props.pending ||
            h.props.navigationAction === null ||
            creatorLeaseKey(lease) !== model.creatorKey
          )
            return null

          return PageContent(s, {
            key: creatorLeaseKey(lease),
            props: {
              page,
              navigationId: h.props.navigationId,
              navigationAction: h.props.navigationAction,
              active: true,
            },
            onEmit: {
              RequestedRefresh: () => RoutedChromeMessage.RequestedCreatorRefresh({ lease }),
            },
          })
        },
      )

    const dashboardContent = () =>
      h.keepAlive(
        ({ key, props }) => {
          const retained = dashboardContentKey(props.realm, props.dashboardPrincipalId, props.url)

          return retained !== null && key === retained
        },
        (s) => {
          if (page && h.props.navigationAction !== null && retainedDashboardKey !== null) {
            return PageContent(s, {
              key: retainedDashboardKey,
              props: {
                page,
                navigationId: h.props.navigationId,
                navigationAction: h.props.navigationAction,
                active: true,
              },
              onEmit: {
                RequestedRefresh: () => RoutedChromeMessage.RequestedRefreshPageContent(),
              },
            })
          }

          return null
        },
      )

    const content = () => {
      const preview = h.props.preview

      if (preview)
        return h.section.class('tweet-reader-shell tweet-reader-layout').children(
          ReaderPreviewHeader(
            h,
            { at: preview.post.createdAt, renderedAt: Date.now() },
            h.props.previewNeighbours,
            h.props.failed ? RoutedChromeMessage.RequestedRefreshPageContent() : undefined,
            model.readingDisplay?.identity === (h.props.readerPrincipalId ?? 'anonymous')
              ? model.readingDisplay
              : undefined,
          ),
          h.div.class('space-y-4').children(
            preview.post.parentPostId &&
              preview.root.id !== preview.post.id &&
              QuoteCard(h, preview.root),
            h.article
              .attr('data-reader-preview', preview.post.slug)
              .class('space-y-4 rounded-lg border border-border/60 bg-card/60 p-4 shadow-sm sm:p-5')
              .children(TweetBody(h, preview, null), ReaderPreviewFooter(h)),
            ReaderPreviewReplies(
              h,
              h.props.shellPrincipal !== null,
              (preview.post.replyCount ?? 0) > 0,
            ),
          ),
        )

      if (h.props.readerPending && reader?.tweet) return h.text('')

      if (
        page &&
        (h.props.navigationAction !== null || h.props.spotlightPending || h.props.pending)
      ) {
        if (isReaderPageDocument(page) || retainedDashboardKey !== null || creatorKey !== null)
          return h.text('')

        return PageContent(h, {
          key: `${h.props.realm}:${h.props.epoch}:${isPrivatePageUrl(url) ? 'private' : 'public'}`,
          props: {
            page,
            navigationId: h.props.navigationId,
            navigationAction: h.props.navigationAction ?? 'replace',
            active: true,
          },
          onEmit: {
            RequestedRefresh: () => RoutedChromeMessage.RequestedRefreshPageContent(),
          },
        })
      }

      const tweetRoute = concreteSlug(url) !== null || url.pathname === '/tweet/latest'

      const readerPlaceholder =
        'min-h-32 space-y-4 rounded-lg border border-border/60 bg-card/60 p-5'

      if (h.props.failed)
        return h.section
          .class(tweetRoute ? 'tweet-reader-shell tweet-reader-layout' : 'page')
          .children(
            tweetRoute &&
              ReaderPreviewHeader(h, null, null, RoutedChromeMessage.RequestedRefreshPageContent()),
            h.div
              .class(tweetRoute ? readerPlaceholder : 'space-y-4')
              .children(
                h.p.attr('role', 'alert').children('This page is unavailable. Try again.'),
                !tweetRoute &&
                  h.button
                    .attr('type', 'button')
                    .on('click', RoutedChromeMessage.RequestedRefreshPageContent())
                    .children('Retry'),
              ),
          )

      if (tweetRoute)
        return h.section
          .attr('role', 'status')
          .class('tweet-reader-shell tweet-reader-layout')
          .children(
            ReaderPreviewHeader(h, null),
            h.div
              .class(`${readerPlaceholder} motion-safe:animate-pulse`)
              .children(
                h.span.class('sr-only').children('Loading tweet…'),
                h.div.class('h-5 w-1/3 bg-muted'),
                h.div.class('h-4 w-full bg-muted'),
                h.div.class('h-4 w-2/3 bg-muted'),
              ),
          )

      const route = parseRoute(url.pathname)

      return PageRoute.guards.Detail(route) && route.kind === 'editorial'
        ? editorialDetailSkeleton(h)
        : pageSkeleton(h)
    }

    const site = h.div.class('site').children(
      h.props.readerPrefetchPages.length > 0
        ? ReaderNeighbourPrefetch(h, {
            key: JSON.stringify(h.props.readerPrefetchPages),
            props: { pages: h.props.readerPrefetchPages },
          })
        : null,
      SearchDialog(h, {
        key: h.props.realm,
        props: {
          open: h.props.searchOpen,
          showTrigger: false,
          principal: page ? principal : h.props.shellPrincipal,
          currentPath: `${url.pathname}${url.search}`,
          queryScope: {
            realm: h.props.realm,
            principalId: page ? (principal?.id ?? null) : (h.props.shellPrincipal?.id ?? null),
            known: page ? principalKnown : h.props.shellPrincipalKnown,
            epoch: h.props.epoch,
            origin: url.origin,
          },
        },
        onEmit: {
          RequestedOpen: () => RoutedChromeMessage.RequestedOpenSearchDialog(),
          RequestedClose: () => RoutedChromeMessage.RequestedCloseSearchDialog(),
        },
      }),
      StationNavigation(h, {
        props: page
          ? { url: url.href, principal, principalKnown }
          : {
              url: url.href,
              principal: h.props.shellPrincipal,
              principalKnown: h.props.shellPrincipalKnown,
            },
        onEmit: {
          RequestedSearch: () => RoutedChromeMessage.RequestedSearchStationNavigation(),
        },
      }),
      h.props.pending || h.props.refreshing
        ? h.div
            .attr('role', 'status')
            .attr('aria-label', 'Loading page')
            .class('pointer-events-none fixed inset-x-0 top-0 z-50 h-0.5 bg-highlight')
            .attr('data-reader-loading', concreteSlug(url) !== null ? '' : undefined)
        : null,
      h.main
        .key('main-content')
        .attr('id', 'main-content')
        .attr('data-reader-active', h.props.readerError ? 'true' : undefined)
        .attr('data-reader-status', h.props.readerError ? 'error' : undefined)
        .attr('data-reader-request', h.props.readerError ? String(h.props.navigationId) : undefined)
        .attr('data-reader-destination', h.props.readerError ? url.href : undefined)
        .attr(
          'aria-busy',
          String(!h.props.failed && (page === null || h.props.navigationAction === null)),
        )
        .children(
          h.keepAlive(
            ({ key, props }) => key === readerKey(props.realm, props.readerPrincipalId),
            (s) =>
              readerUrl
                ? h.div
                    .attr(
                      'hidden',
                      !h.props.preview &&
                        ((reader !== null &&
                          page === reader &&
                          h.props.navigationAction !== null) ||
                          h.props.readerPending)
                        ? undefined
                        : '',
                    )
                    .attr('inert', h.props.readerActive ? undefined : '')
                    .children(
                      ReaderContent(s, {
                        key: readerKey(h.props.realm, h.props.readerPrincipalId),
                        props: {
                          page: reader,
                          url: readerUrl,
                          principalId: h.props.readerPrincipalId,
                          navigationId: h.props.navigationId,
                          navigationAction: h.props.navigationAction ?? 'initial',
                          active: h.props.readerActive,
                          visible: h.props.readerActive || h.props.readerPending,
                        },
                        onEmit: {
                          ChangedReadingDisplay: (display) =>
                            RoutedChromeMessage.ChangedReadingDisplay(display),
                          RequestedRefresh: () => RoutedChromeMessage.RequestedRefreshPageContent(),
                        },
                      }),
                    )
                : null,
          ),
          dashboardContent(),
          creatorContent(),
          content(),
          h.props.failed && page && !h.props.preview
            ? h.section
                .class('page')
                .attr('role', 'alert')
                .children(
                  h.p.children('Could not refresh this page. Showing the last loaded content.'),
                  h.button
                    .attr('type', 'button')
                    .on('click', RoutedChromeMessage.RequestedRefreshPageContent())
                    .children('Retry'),
                )
            : null,
        ),
      PersistentPlayer(h, { props: { renderMini: false } }),
      SpotifyToast(h, {}),
      AppleStatus(h, {}),
    )

    return MediaPreviewBoundary(h, {
      slots: { content: site },
      onEmit: { Denied: () => undefined },
    })
  },
})

export const RoutedApplicationDefinition = Html.component({
  name: 'RoutedApplication',
  props: AppBootstrap,
  model: RoutedApplicationModel,
  message: RoutedApplicationMessage,
  restore: false,
  queries: {
    page: {
      query: GetPage,
      args: ({ props, model }) =>
        pageQueryArgs(pageDocumentUrl(model, props.url), model.identity, props.realm),
      onChange: () => RoutedApplicationMessage.ChangedPage(),
    },
    preview: {
      query: PublicReaderScreen,
      args: ({ props, model }) => {
        const slug = concreteSlug(routeUrl(model.route, props.url))
        const source = model.readerPath ? concreteSlug(model.readerPath) : null

        return (model.pending || model.previewBackDirection !== null) &&
          source &&
          slug &&
          source !== slug
          ? { origin: props.url.origin, realm: props.realm, slug }
          : undefined
      },
    },
    retainedReader: {
      query: GetPage,
      args: ({ props, model }) =>
        model.readerPath !== null && model.identity.known && model.identity.principalId === null
          ? {
              path: model.readerPath,
              identity: { ...model.identity, epoch: model.readerEpoch },
              realm: props.realm,
            }
          : undefined,
    },
    retainedSpotlight: {
      query: GetPage,
      args: ({ props, model }) => {
        if (
          model.spotlightPath === null ||
          !model.identity.known ||
          model.identity.principalId !== null
        )
          return undefined
        const source = new URL(model.spotlightPath, props.url)

        return sameSpotlightPositionPath(source, routeUrl(model.route, props.url))
          ? pageQueryArgs(source, model.identity, props.realm)
          : undefined
      },
    },
    retainedPublic: {
      query: GetPage,
      args: ({ props, model }) =>
        model.retainedPublicPath !== null &&
        model.retainedPublicRealm === props.realm &&
        model.identity.known &&
        model.identity.principalId === null
          ? {
              path: model.retainedPublicPath,
              identity: { ...model.identity, epoch: model.retainedPublicEpoch },
              realm: props.realm,
            }
          : undefined,
    },
  },
})

const changedAuthentication = RoutedApplicationDefinition.update(($) => {
  const next = $.evolve({
    identity: nextIdentity($.model.identity),
    pending: true,
    searchOpen: false,
    navigationId: $.model.navigationId + 1,
    membershipPrincipalId: null,
    membershipPrincipalKnown: false,
    shellPrincipal: null,
    shellPrincipalKnown: false,
    readerPath: null,
    spotlightPath: null,
    spotlightDocumentPath: null,
    readerPrincipalId: null,
    spotifyIdentity: 'anonymous',
    retainedPublicPath: null,
    retainedPublicRealm: null,
    readerNavigationPending: false,
    previewBackDirection: null,
    outgoingPublic: null,
    readerHistory: [],
    acceptedReaderNavigation: null,
    creatorLease: null,
  }).run(InvalidatePages.make({}).pipe(Command.asNoop))

  return $.model.pending ? next : next.run(startedNavigation())
})

const retryPage = RoutedApplicationDefinition.update(($) => {
  const url = routeUrl($.model.route, $.props.url)

  const anonymousPublic =
    $.model.identity.known && $.model.identity.principalId === null && !isPrivatePageUrl(url)

  const identity = anonymousPublic ? $.model.identity : nextIdentity($.model.identity)

  const verified = $.model.pending
    ? null
    : creatorLeaseForPage(
        currentPageDocument($.queries.page),
        url,
        $.props.realm,
        $.model.identity.epoch,
        $.model.navigationId,
        $.model.creatorLease,
      )

  const creatorLease = verified
    ? {
        ...verified,
        verificationEpoch: identity.epoch,
        navigationId: $.model.navigationId + 1,
      }
    : null

  const next = $.evolve({
    identity,
    pending: true,
    searchOpen: false,
    navigationId: $.model.navigationId + 1,
    readerNavigationPending: false,
    retainedPublicPath: anonymousPublic ? $.model.retainedPublicPath : null,
    retainedPublicRealm: anonymousPublic ? $.model.retainedPublicRealm : null,
    creatorLease,
  }).run(InvalidatePages.make({}).pipe(Command.asNoop))

  return $.model.pending ? next : next.run(startedNavigation())
})

const RoutedApplicationWithApple = RoutedApplicationDefinition.make({
  init: ({ props }) => ({
    route: routeFromUrl(props.url),
    identity: props.identity,
    pending: false,
    searchOpen: false,
    navigationId: 0,
    navigationAction: 'initial',
    readerPath: null,
    readerEpoch: props.identity.epoch,
    spotlightPath: null,
    spotlightDocumentPath: null,
    readerPrincipalId: props.identity.known ? props.identity.principalId : null,
    spotifyIdentity: props.identity.known
      ? (props.identity.principalId ?? 'anonymous')
      : 'anonymous',
    membershipPrincipalId: props.identity.known ? props.identity.principalId : null,
    membershipPrincipalKnown: props.identity.known,
    shellPrincipal: null,
    shellPrincipalKnown: false,
    retainedPublicPath: null,
    retainedPublicEpoch: props.identity.epoch,
    retainedPublicRealm: null,
    readerNavigationPending: false,
    previewBackDirection: null,
    outgoingPublic: null,
    readerHistory: [],
    acceptedReaderNavigation: null,
    creatorLease: null,
  }),
  subscriptions: ({ model }) => [
    routeSubscription(model.route, (route) => RoutedApplicationMessage.ChangedRoute({ route })),
  ],
  update: {
    ChangedRoute: ($, { route }) => {
      if (AppRoute.print(route) === AppRoute.print($.model.route)) return $.model

      const nextUrl = routeUrl(route, $.props.url)
      const previousUrl = routeUrl($.model.route, $.props.url)
      const loaded = $.model.pending ? undefined : currentPageDocument($.queries.page)
      const outgoingEntry = readerHistoryEntry(loaded, previousUrl)

      let readerHistory = outgoingEntry
        ? rememberReader($.model.readerHistory, outgoingEntry)
        : $.model.readerHistory

      if (loaded?.status === 403 || loaded?.status === 404)
        readerHistory = forgetReader(readerHistory, concreteSlug(previousUrl))

      const cachedDestination = readerHistory.find((entry) => entry.slug === concreteSlug(nextUrl))

      if (cachedDestination) readerHistory = rememberReader(readerHistory, cachedDestination)

      const documentUrl = pageDocumentUrl($.model, $.props.url)
      const spotlightDocumentPath = loadedSpotlightPath(loaded, documentUrl)

      if (
        spotlightDocumentPath !== null &&
        sameSpotlightPositionPath(documentUrl, previousUrl) &&
        sameSpotlightPositionPath(documentUrl, nextUrl)
      )
        return $.evolve({ route, spotlightDocumentPath })

      const shell = verifiedShell(loaded)
      const parsed = parseRoute(nextUrl.pathname)
      const identity = pageIdentityForNavigation($.model.identity, nextUrl)
      const destinationSlug = concreteSlug(nextUrl)
      const currentSlug = concreteSlug(previousUrl)
      let previewBackDirection: 'older' | 'newer' | null = null

      if (
        loaded?.status === 200 &&
        loaded.failure === null &&
        loaded.tweet?.post.slug === currentSlug &&
        currentSlug &&
        destinationSlug
      ) {
        if (loaded.neighbours?.older === destinationSlug) previewBackDirection = 'newer'

        if (loaded.neighbours?.newer === destinationSlug) previewBackDirection = 'older'
      }

      const freshReader =
        previousUrl.pathname !== nextUrl.pathname &&
        PageRoute.guards.Detail(parsed) &&
        parsed.kind === 'tweets' &&
        parseCheckpoint(parsed.slug) !== null

      const nextIdentity =
        freshReader && identity.epoch === $.model.identity.epoch
          ? { ...identity, epoch: identity.epoch + 1 }
          : identity

      return $.evolve({
        route,
        identity: nextIdentity,
        pending: true,
        searchOpen: false,
        navigationId: $.model.navigationId + 1,
        navigationAction: null,
        creatorLease: null,
        spotlightDocumentPath: null,
        shellPrincipal: shell ? shell.principal : $.model.shellPrincipal,
        shellPrincipalKnown: shell ? true : $.model.shellPrincipalKnown,
        readerNavigationPending:
          PageRoute.guards.Detail(parsed) &&
          parsed.kind === 'tweets' &&
          parseCheckpoint(parsed.slug) !== null,
        previewBackDirection,
        outgoingPublic: previewBackDirection ? publicTweet(loaded, previousUrl) : null,
        readerHistory,
        retainedPublicPath:
          nextIdentity.known && nextIdentity.principalId === null && !isPrivatePageUrl(nextUrl)
            ? $.model.retainedPublicPath
            : null,
        retainedPublicRealm:
          nextIdentity.known && nextIdentity.principalId === null && !isPrivatePageUrl(nextUrl)
            ? $.model.retainedPublicRealm
            : null,
      })
        .run(startedNavigation())
        .run(ReadRouteLocation.make({ held: route, navigationId: $.model.navigationId + 1 }))
    },
    ChangedPage: ($) => {
      const result = $.queries.page
      const page = currentPageDocument(result)

      if (page?.status === 401) {
        if (
          $.model.identity.known ||
          $.model.membershipPrincipalKnown ||
          $.model.creatorLease !== null
        )
          return changedAuthentication($, RoutedApplicationMessage.ChangedAuthentication())

        if (!$.model.pending) return $.evolve({ readerHistory: [] })

        return $.evolve({
          pending: false,
          creatorLease: null,
          membershipPrincipalId: null,
          membershipPrincipalKnown: false,
          shellPrincipal: null,
          shellPrincipalKnown: false,
          readerHistory: [],
        }).run(completedNavigation('failed'))
      }

      if (page) {
        const canonical = URL.parse(page.url, $.props.url)

        if (
          canonical &&
          canonical.origin === $.props.url.origin &&
          pathOf(canonical) !== AppRoute.print($.model.route) &&
          pathOf(canonical) !== $.model.spotlightDocumentPath
        )
          return $.run(
            FollowPageLocation.make({
              held: $.model.route,
              url: Redacted.make(canonical),
              replace: true,
            }).pipe(Command.asNoop),
          )

        const readerPrincipalId =
          page.principalKnown === false ? $.model.readerPrincipalId : (page.principal?.id ?? null)

        let readerPath = readerPrincipalId === $.model.readerPrincipalId ? $.model.readerPath : null

        if (isReaderPageDocument(page)) readerPath = pathOf(new URL(page.url))

        const readerEpoch = isReaderPageDocument(page)
          ? $.model.identity.epoch
          : $.model.readerEpoch

        const spotlightPath =
          canonical?.origin === $.props.url.origin &&
          isPublicPageDocument(page) &&
          page.items.some((item) => item.richContent?.layout === 'spotlight')
            ? pathOf(canonical)
            : null

        const spotifyIdentity =
          page.principalKnown === false
            ? $.model.spotifyIdentity
            : (page.principal?.id ?? 'anonymous')

        const membershipPrincipalKnown = page.principalKnown ?? true
        const membershipPrincipalId = membershipPrincipalKnown ? (page.principal?.id ?? null) : null

        const identityChanged =
          $.model.membershipPrincipalKnown &&
          membershipPrincipalKnown &&
          membershipPrincipalId !== $.model.membershipPrincipalId

        const currentUrl = routeUrl($.model.route, $.props.url)
        const entry = readerHistoryEntry(page, currentUrl)
        let readerHistory = identityChanged ? [] : $.model.readerHistory

        if (entry) readerHistory = rememberReader(readerHistory, entry)
        else if (page.status === 200 || (page.status >= 400 && page.status < 500))
          readerHistory = forgetReader(readerHistory, concreteSlug(currentUrl))

        const creatorLease = creatorLeaseForPage(
          page,
          routeUrl($.model.route, $.props.url),
          $.props.realm,
          $.model.identity.epoch,
          $.model.navigationId,
          $.model.creatorLease,
        )

        const retainPublic =
          $.model.identity.known &&
          $.model.identity.principalId === null &&
          page.principalKnown === true &&
          isPublicPageDocument(page)

        const retainedPublicPath = retainPublic && canonical ? pathOf(canonical) : null

        const retainedPublicEpoch = retainPublic
          ? $.model.identity.epoch
          : $.model.retainedPublicEpoch

        const retainedPublicRealm = retainPublic ? $.props.realm : null

        const refreshSpotify =
          $.model.readerNavigationPending &&
          page.status === 200 &&
          page.failure === null &&
          page.principalKnown === true &&
          page.tweet !== null &&
          isReaderPageDocument(page)

        if ($.model.pending && $.model.navigationAction !== null) {
          const next = $.evolve({
            pending: false,
            readerPath,
            readerEpoch,
            spotlightPath,
            readerPrincipalId,
            spotifyIdentity,
            membershipPrincipalId,
            membershipPrincipalKnown,
            retainedPublicPath,
            retainedPublicEpoch,
            retainedPublicRealm,
            creatorLease,
            readerNavigationPending: false,
            previewBackDirection: null,
            outgoingPublic: null,
            readerHistory,
            acceptedReaderNavigation: refreshSpotify
              ? { url: page.url, navigationId: $.model.navigationId, identity: spotifyIdentity }
              : $.model.acceptedReaderNavigation,
          }).run(completedNavigation())

          return next
        }

        return readerPath === $.model.readerPath &&
          readerEpoch === $.model.readerEpoch &&
          spotlightPath === $.model.spotlightPath &&
          readerPrincipalId === $.model.readerPrincipalId &&
          spotifyIdentity === $.model.spotifyIdentity &&
          membershipPrincipalId === $.model.membershipPrincipalId &&
          membershipPrincipalKnown === $.model.membershipPrincipalKnown &&
          retainedPublicPath === $.model.retainedPublicPath &&
          retainedPublicEpoch === $.model.retainedPublicEpoch &&
          retainedPublicRealm === $.model.retainedPublicRealm &&
          readerHistory === $.model.readerHistory &&
          (creatorLease === $.model.creatorLease ||
            (creatorLease !== null && sameCreatorLease($.model.creatorLease, creatorLease)))
          ? $.model
          : $.evolve({
              readerPath,
              readerEpoch,
              spotlightPath,
              readerPrincipalId,
              spotifyIdentity,
              membershipPrincipalId,
              membershipPrincipalKnown,
              retainedPublicPath,
              retainedPublicEpoch,
              retainedPublicRealm,
              creatorLease,
              readerHistory,
            })
      }

      if (!AsyncResult.isFailure(result) || result.waiting) return $.model

      const error = Option.getOrUndefined(AsyncResult.error(result))
      const redirect = error?.location ? URL.parse(error.location, $.props.url) : null

      const readerHistory =
        error?.status === 403 || error?.status === 404
          ? forgetReader($.model.readerHistory, concreteSlug(routeUrl($.model.route, $.props.url)))
          : $.model.readerHistory

      if (
        error?.status === 401 &&
        ($.model.identity.known ||
          $.model.membershipPrincipalKnown ||
          $.model.creatorLease !== null)
      )
        return changedAuthentication($, RoutedApplicationMessage.ChangedAuthentication())

      const rollback = $.model.pending
        ? failedReaderPushReturn(
            Option.getOrUndefined(AsyncResult.value($.queries.retainedReader)),
            routeUrl($.model.route, $.props.url),
            $.model.identity,
            $.model.navigationAction,
            error,
          )
        : undefined

      if (rollback)
        return $.evolve({ pending: false })
          .run(completedNavigation('failed'))
          .run(
            FollowPageLocation.make({
              held: $.model.route,
              url: Redacted.make(rollback),
              replace: true,
            }).pipe(Command.asNoop),
          )

      const redirecting =
        error?.reason === 'redirect' &&
        redirect?.origin === $.props.url.origin &&
        pathOf(redirect) !== AppRoute.print($.model.route)

      if (error?.reason === 'identity' && $.model.identity.known) {
        const next = $.evolve({
          identity: nextIdentity($.model.identity),
          pending: true,
          searchOpen: false,
          membershipPrincipalId: null,
          membershipPrincipalKnown: false,
          shellPrincipal: null,
          shellPrincipalKnown: false,
          readerPath: null,
          spotlightPath: null,
          spotlightDocumentPath: null,
          readerPrincipalId: null,
          spotifyIdentity: 'anonymous',
          retainedPublicPath: null,
          retainedPublicRealm: null,
          readerNavigationPending: false,
          previewBackDirection: null,
          outgoingPublic: null,
          readerHistory: [],
          acceptedReaderNavigation: null,
          creatorLease: null,
        }).run(InvalidatePages.make({}).pipe(Command.asNoop))

        return $.model.pending ? next : next.run(startedNavigation())
      }

      const keepShell = error?.reason === 'transport' || !$.model.shellPrincipalKnown
      const shell = keepShell ? {} : { shellPrincipal: null, shellPrincipalKnown: false }

      if (redirecting && redirect)
        return $.evolve(shell).run(
          FollowPageLocation.make({
            held: $.model.route,
            url: Redacted.make(redirect),
            replace: true,
          }).pipe(Command.asNoop),
        )

      if ($.model.pending && $.model.navigationAction !== null)
        return $.evolve({
          pending: false,
          readerNavigationPending: false,
          creatorLease: null,
          readerHistory,
          ...shell,
        }).run(completedNavigation(error?.reason === 'transport' ? 'failed' : 'succeeded'))

      return keepShell && readerHistory === $.model.readerHistory
        ? $.model
        : $.evolve({ ...shell, readerHistory })
    },
    RequestedSearchNavigation: ($) => $.evolve({ searchOpen: true }),
    RequestedCloseSearch: ($) => $.evolve({ searchOpen: false }),
    ObservedRouteLocation: ($, { held, navigationId, action }) => {
      if (
        navigationId !== $.model.navigationId ||
        AppRoute.print(held) !== AppRoute.print($.model.route)
      )
        return $.model

      const result = $.queries.page
      const page = currentPageDocument(result)
      const canonical = page ? URL.parse(page.url, $.props.url) : null
      const error = Option.getOrUndefined(AsyncResult.error(result))
      const redirect = error?.location ? URL.parse(error.location, $.props.url) : null

      if (page?.status === 401 || error?.status === 401)
        return $.evolve({ navigationAction: action })

      const redirecting =
        error?.reason === 'redirect' &&
        redirect?.origin === $.props.url.origin &&
        pathOf(redirect) !== AppRoute.print($.model.route)

      const ready =
        canonical?.origin === $.props.url.origin &&
        pathOf(canonical) === AppRoute.print($.model.route)

      const failed =
        AsyncResult.isFailure(result) &&
        !result.waiting &&
        !(error?.reason === 'identity' && $.model.identity.known) &&
        !redirecting

      const rollback =
        $.model.pending && failed
          ? failedReaderPushReturn(
              Option.getOrUndefined(AsyncResult.value($.queries.retainedReader)),
              routeUrl($.model.route, $.props.url),
              $.model.identity,
              action,
              error,
            )
          : undefined

      if (rollback)
        return $.evolve({ navigationAction: action, pending: false })
          .run(completedNavigation('failed'))
          .run(
            FollowPageLocation.make({
              held: $.model.route,
              url: Redacted.make(rollback),
              replace: true,
            }).pipe(Command.asNoop),
          )

      if ($.model.pending && (ready || failed)) {
        const refreshSpotify =
          ready &&
          $.model.readerNavigationPending &&
          page?.status === 200 &&
          page.failure === null &&
          page.principalKnown === true &&
          page.tweet !== null &&
          isReaderPageDocument(page)

        const next = $.evolve({
          navigationAction: action,
          pending: false,
          creatorLease: failed ? null : $.model.creatorLease,
          readerNavigationPending: false,
          previewBackDirection: ready ? null : $.model.previewBackDirection,
          outgoingPublic: ready ? null : $.model.outgoingPublic,
          acceptedReaderNavigation:
            refreshSpotify && page
              ? {
                  url: page.url,
                  navigationId: $.model.navigationId,
                  identity: page.principal?.id ?? 'anonymous',
                }
              : $.model.acceptedReaderNavigation,
        }).run(
          completedNavigation(failed && error?.reason === 'transport' ? 'failed' : 'succeeded'),
        )

        return next
      }

      return $.evolve({ navigationAction: action })
    },
    ChangedAuthentication: changedAuthentication,
    ClickedRetryPage: retryPage,
    RequestedCreatorRefresh: ($, { lease }) =>
      $.model.pending ||
      !sameCreatorLease($.model.creatorLease, lease) ||
      lease.realm !== $.props.realm ||
      lease.url !== routeUrl($.model.route, $.props.url).href
        ? $.model
        : retryPage($, RoutedApplicationMessage.ClickedRetryPage()),
  },
  head: ({ props, model, queries }) => {
    const page = visiblePageDocument(
      queries.page,
      routeUrl(model.route, props.url),
      model.identity,
      {
        page: retainedPublicSnapshot(
          queries.retainedPublic,
          model.retainedPublicPath,
          props.url,
          model.identity,
        ),
        realm: model.retainedPublicRealm,
        currentRealm: props.realm,
      },
    )

    if (page) {
      const url = URL.parse(page.url, props.url) ?? routeUrl(model.route, props.url)

      const metadata =
        page.metadata ?? makeStaticSiteMetadata(page.title, page.description, url.pathname)

      const head = siteHead(metadata)

      return isPrivatePageUrl(url) ||
        page.status !== 200 ||
        page.items.some((item) => item.draft) ||
        page.shows?.shows.some((show) => show.draft) ||
        page.shows?.episodes?.data.some((episode) => episode.draft) ||
        page.tweet?.post.draft
        ? [...head, HtmlHead.meta({ name: 'robots', content: 'noindex, nofollow' })]
        : head
    }

    if (
      AsyncResult.isInitial(queries.page) &&
      model.identity.epoch === props.identity.epoch &&
      AppRoute.print(model.route) === pathOf(props.url)
    )
      return isPrivatePageUrl(props.url)
        ? [
            ...siteHead(props.metadata),
            HtmlHead.meta({ name: 'robots', content: 'noindex, nofollow' }),
          ]
        : siteHead(props.metadata)

    return [
      HtmlHead.lang('en'),
      Head.title(
        AsyncResult.isFailure(queries.page)
          ? 'Page unavailable | goosebumps.fm'
          : 'Loading | goosebumps.fm',
      ),
      HtmlHead.meta({ name: 'robots', content: 'noindex, nofollow' }),
    ]
  },
  view: (h, model) => {
    const freshPage = currentPageDocument(h.queries.page)

    const currentUnauthorized =
      freshPage?.status === 401 ||
      (AsyncResult.isFailure(h.queries.page) &&
        !h.queries.page.waiting &&
        Option.getOrUndefined(AsyncResult.error(h.queries.page))?.status === 401)

    const shellVisible = model.shellPrincipalKnown && !currentUnauthorized

    const spotlight = model.pending
      ? retainedSpotlightDocument(
          Option.getOrUndefined(AsyncResult.value(h.queries.retainedSpotlight)) ??
            Option.getOrUndefined(h.previous.retainedSpotlight),
          routeUrl(model.route, h.props.url),
          model.identity,
        )
      : undefined

    const visiblePage =
      visiblePageDocument(h.queries.page, routeUrl(model.route, h.props.url), model.identity, {
        page: retainedPublicSnapshot(
          h.queries.retainedPublic,
          model.retainedPublicPath,
          h.props.url,
          model.identity,
        ),
        realm: model.retainedPublicRealm,
        currentRealm: h.props.realm,
      }) ?? spotlight

    const destination = routeUrl(model.route, h.props.url)
    const destinationRoute = parseRoute(destination.pathname)
    const visibleUrl = visiblePage ? URL.parse(visiblePage.url, destination) : null

    const page =
      model.pending &&
      PageRoute.guards.Detail(destinationRoute) &&
      destinationRoute.kind === 'editorial' &&
      visibleUrl !== null &&
      visibleUrl.pathname !== destination.pathname
        ? undefined
        : visiblePage

    const principal = page?.principal ?? null

    const membershipPrincipalKnown =
      !currentUnauthorized &&
      (freshPage ? (freshPage.principalKnown ?? true) : model.membershipPrincipalKnown)

    const membershipPrincipalId = freshPage
      ? (freshPage.principal?.id ?? null)
      : model.membershipPrincipalId

    const url = routeUrl(model.route, h.props.url)

    const retainedReader =
      Option.getOrUndefined(AsyncResult.value(h.queries.retainedReader)) ??
      Option.getOrUndefined(h.previous.retainedReader)

    let reader = page && isReaderPageDocument(page) ? page : undefined

    if (
      reader === undefined &&
      model.identity.known &&
      model.identity.principalId === null &&
      retainedReader &&
      isPublicReaderDocument(retainedReader)
    )
      reader = retainedReader

    const readerActive =
      reader !== undefined && page === reader && model.navigationAction !== null && !model.pending

    const readerRoute = parseRoute(url.pathname)

    const readerPending =
      model.pending &&
      model.identity.known &&
      model.identity.principalId === null &&
      reader !== undefined &&
      isPublicReaderDocument(reader) &&
      new URL(reader.url).origin === url.origin &&
      PageRoute.guards.Detail(readerRoute) &&
      readerRoute.kind === 'tweets' &&
      parseCheckpoint(readerRoute.slug) !== null

    const readerPrincipalId =
      page && page.principalKnown !== false ? (page.principal?.id ?? null) : model.readerPrincipalId

    let readerUrl = reader ? URL.parse(reader.url, h.props.url) : null

    if (readerUrl === null && readerPrincipalId === model.readerPrincipalId && model.readerPath)
      readerUrl = URL.parse(model.readerPath, h.props.url)

    const neighbourPages = readerNeighbourPageArgs(
      !model.pending &&
        model.navigationAction !== null &&
        freshPage &&
        isReaderPageDocument(freshPage)
        ? freshPage
        : undefined,
      url,
      h.props.realm,
      model.readerHistory.map((entry) => entry.slug),
    )

    const previewResult = Option.getOrUndefined(AsyncResult.value(h.queries.preview))
    const sourceSlug = model.readerPath ? concreteSlug(model.readerPath) : null
    const targetSlug = concreteSlug(url)
    const cachedTarget = model.readerHistory.find((entry) => entry.slug === targetSlug)
    const authoritative = readerHistoryEntry(freshPage, url)

    const targetPreview =
      authoritative?.screen ??
      cachedTarget?.screen ??
      (previewResult?.post.slug === targetSlug ? previewResult : undefined)

    const outgoingPreview =
      model.outgoingPublic?.post.slug === sourceSlug ? model.outgoingPublic : undefined

    const refreshPreview = !page && !model.pending ? refreshingTweet(h.queries.page, url) : null
    const error = Option.getOrUndefined(AsyncResult.error(h.queries.page))

    const blockedPreview =
      (freshPage !== undefined && (freshPage.status !== 200 || freshPage.failure !== null)) ||
      (error !== undefined &&
        !h.queries.page.waiting &&
        (error.reason !== 'transport' || (error.status !== 0 && error.status < 500)))

    const failedPreview =
      !model.pending &&
      model.readerPrincipalId !== null &&
      (model.previewBackDirection !== null || cachedTarget !== undefined) &&
      error?.reason === 'transport' &&
      (error.status === 0 || error.status >= 500)
        ? targetPreview
        : undefined

    let preview = null

    if (!blockedPreview) {
      if (model.pending && targetSlug) preview = targetPreview ?? outgoingPreview ?? null
      else preview = failedPreview ?? refreshPreview ?? null
    }

    let previewNeighbours: { older: string | null; newer: string | null } | null = null

    if (targetPreview && (authoritative || cachedTarget)) {
      const entry = authoritative ?? cachedTarget
      previewNeighbours = entry ? { older: entry.older, newer: entry.newer } : null
    } else if (
      targetPreview &&
      sourceSlug &&
      targetSlug &&
      outgoingPreview?.post.slug === sourceSlug
    ) {
      previewNeighbours = {
        older: model.previewBackDirection === 'older' ? sourceSlug : null,
        newer: model.previewBackDirection === 'newer' ? sourceSlug : null,
      }
    }

    return AppleProvider(h, {
      props: {
        identity:
          page && page.principalKnown !== false
            ? (principal?.id ?? 'anonymous')
            : model.spotifyIdentity,
        enabled: shellVisible && model.shellPrincipal?.role === 'admin',
      },
      view: () =>
        SpotifyProvider(h, {
          props: {
            identity:
              page && page.principalKnown !== false
                ? (principal?.id ?? 'anonymous')
                : model.spotifyIdentity,
          },
          view: () =>
            PlayerProvider(h, {
              props: {
                principalId: membershipPrincipalKnown ? membershipPrincipalId : null,
                principalKnown: membershipPrincipalKnown,
                authorizationSuspended: !membershipPrincipalKnown,
                returnTo: pathOf(url),
              },
              view: () =>
                MembershipProvider(h, {
                  props: {
                    principalId: membershipPrincipalKnown ? membershipPrincipalId : null,
                    principalKnown: membershipPrincipalKnown,
                    lifecycle: {
                      navigationId: model.navigationId,
                      pending: freshPage === undefined || model.pending,
                    },
                  },
                  onEmit: {
                    RequestedPrincipalRefresh: () =>
                      RoutedApplicationMessage.ChangedAuthentication(),
                  },
                  view: () =>
                    RoutedChrome(h, {
                      props: {
                        url,
                        realm: h.props.realm,
                        epoch: model.identity.epoch,
                        page: page ?? null,
                        reader: reader ?? null,
                        readerUrl,
                        readerPrincipalId,
                        dashboardPrincipalId: membershipPrincipalKnown
                          ? membershipPrincipalId
                          : null,
                        readerActive,
                        readerPending,
                        preview,
                        previewNeighbours,
                        refreshing: h.queries.page.waiting && concreteSlug(url) !== null,
                        spotlightPending: spotlight !== undefined,
                        readerPrefetchPages: neighbourPages,
                        navigationId: model.navigationId,
                        navigationAction: model.navigationAction,
                        pending: model.pending,
                        failed:
                          AsyncResult.isFailure(h.queries.page) ||
                          (freshPage !== undefined &&
                            PageRoute.guards.Composer(parseRoute(url.pathname)) &&
                            freshPage.principalKnown !== true),
                        readerError:
                          !model.pending &&
                          model.navigationAction !== null &&
                          AsyncResult.isFailure(h.queries.page) &&
                          !h.queries.page.waiting &&
                          Option.getOrUndefined(AsyncResult.error(h.queries.page))?.reason ===
                            'transport' &&
                          (PageRoute.guards.Detail(readerRoute) ||
                            PageRoute.guards.Listing(readerRoute)) &&
                          readerRoute.kind === 'tweets',
                        acceptedReaderNavigation: model.acceptedReaderNavigation,
                        creatorLease: model.creatorLease,
                        creatorVerificationPending:
                          model.pending && h.queries.page.waiting && !currentUnauthorized,
                        searchOpen: model.searchOpen,
                        shellPrincipal: shellVisible ? model.shellPrincipal : null,
                        shellPrincipalKnown: shellVisible,
                      },
                      onEmit: {
                        RequestedSearch: () => RoutedApplicationMessage.RequestedSearchNavigation(),
                        RequestedCloseSearch: () => RoutedApplicationMessage.RequestedCloseSearch(),
                        RequestedRefresh: () => RoutedApplicationMessage.ClickedRetryPage(),
                        RequestedCreatorRefresh: ({ lease }) =>
                          RoutedApplicationMessage.RequestedCreatorRefresh({ lease }),
                      },
                    }),
                }),
            }),
        }),
    })
  },
})

export const RoutedApplicationUnprovided = RoutedApplicationWithApple.pipe(
  Component.provide(appleCommandsLayer),
)

export const RoutedApplicationNoDeps = RoutedApplicationUnprovided.pipe(
  Component.provide(publicReaderScreenLayer()),
)

export const RoutedApplication = RoutedApplicationNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(
      ReportNavigation.layer,
      InvalidatePages.layer,
      FollowPageLocation.layer,
      ReadRouteLocation.layer,
      membershipCommandsLayer,
      spotifyCommandsLayer,
    ),
  ),
)
