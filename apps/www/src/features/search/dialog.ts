import { Command, Component, Query, Router, Subscription, UiSchema } from '@effect/ui'
import { Dialog, ListNavigation } from '@effect/ui-kit'
import { Html, HtmlSubscription } from '@effect/ui/html'
import { SearchResults, type SearchResultItem } from '@gbfm/api/search'
import { Data, Effect, Layer, Match, Predicate, Schema, Stream } from 'effect'

import { isPageUrl } from '../../app/route'
import { Principal } from '../../domain/principal'
import { readTheme, saveTheme, Theme } from '../../theme'
import { glyph } from '../../ui/icons'
import {
  buildPaletteCommands,
  filterPaletteCommands,
  type PaletteCommand,
  type PaletteCommandGroup,
} from './commands'
import { SearchOrigin, SearchQueryScope, searchScopeKey } from './scope'

export const resultHref = (item: SearchResultItem): string | null => {
  const prefixes = new Map([
    ['show', 'shows'],
    ['mix', 'mixes'],
    ['track', 'tracks'],
    ['micro', 'tweet'],
    ['post', 'editorial'],
  ])

  const prefix = prefixes.get(item.type)

  if (prefix) return `/${prefix}/${encodeURIComponent(item.slug)}`

  return item.showSlug ? `/shows/${encodeURIComponent(item.showSlug)}` : null
}

export class SearchCatalog extends Query.Service<SearchCatalog>()('search/SearchCatalog', {
  args: { query: Schema.String, generation: Schema.Number, queryScope: SearchQueryScope },
  success: SearchResults,
  error: Schema.String,
  staleTime: 0,
  idleTimeToLive: 0,
}) {
  static readonly layer = this.toLayer(({ query, queryScope }) =>
    Effect.gen(function* () {
      if (!queryScope.known) return yield* Effect.fail('Search identity is unavailable')
      const url = new URL('/api/search', queryScope.origin)
      url.searchParams.set('q', query)
      url.searchParams.set('limit', '8')

      const response = yield* Effect.tryPromise({
        try: (signal) => fetch(url, { signal, cache: 'no-store', credentials: 'same-origin' }),
        catch: () => 'Search unavailable',
      })

      if (!response.ok) return yield* Effect.fail('Search unavailable')

      const body = yield* Effect.tryPromise({
        try: () => response.json(),
        catch: () => 'Search unavailable',
      })

      return yield* Schema.decodeUnknownEffect(SearchResults)(body).pipe(
        Effect.mapError(() => 'Invalid search response'),
      )
    }),
  )
}

export const SearchMessage = UiSchema.TaggedEnum({
  RequestedOpenSearch: {},
  ToggledSearch: {},
  RequestedCloseSearch: {},
  UpdatedSearchQuery: { query: Schema.String },
  SubmittedSearch: {},
  ClosedSearchExternally: {},
  ChangedSearchScope: { queryScope: SearchQueryScope },
  ClickedSearchResult: { href: Schema.String },
  ClickedCommand: { id: Schema.String },
  MovedHighlight: { key: Schema.Literals(['ArrowDown', 'ArrowUp', 'Home', 'End']) },
  LoadedSearchTheme: { theme: Theme },
})

export const SearchDialogProps = Schema.Struct({
  open: Schema.Boolean,
  showTrigger: Schema.optional(Schema.Boolean),
  queryScope: SearchQueryScope,
  principal: Schema.optional(Schema.NullOr(Principal)),
  currentPath: Schema.optional(Schema.String),
})

export const SearchDialogEvents = UiSchema.TaggedEnum({ RequestedOpen: {}, RequestedClose: {} })

export class NavigateSearch extends Command.Service<NavigateSearch>()('NavigateSearch', {
  args: { href: Schema.String, origin: SearchOrigin },
  success: Component.Noop,
}) {
  static readonly layer = this.toLayer(
    Effect.map(
      Router.Router,
      (router) =>
        ({ href, origin }) =>
          Effect.gen(function* () {
            const target = URL.parse(href, origin)

            if (
              !target ||
              !['http:', 'https:'].includes(target.protocol) ||
              target.username ||
              target.password
            )
              return Component.noop

            if (target.origin === origin && isPageUrl(target))
              yield* router.navigate(`${target.pathname}${target.search}${target.hash}`)
            else yield* router.load(target.href)

            return Component.noop
          }),
    ),
  )
}

const nextTheme = (theme: Theme): Theme => {
  if (theme === 'system') return 'light'

  if (theme === 'light') return 'dark'

  return 'system'
}

export const CycleSearchTheme = Command.make('search/CycleTheme', { args: {} }, () =>
  Effect.sync(() => {
    const theme = nextTheme(readTheme())
    saveTheme(theme)

    return SearchMessage.LoadedSearchTheme({ theme })
  }),
)

export class SignOutFromSearch extends Command.Service<SignOutFromSearch>()(
  'search/SignOutFromSearch',
  {
    args: { origin: SearchOrigin },
    success: Component.Noop,
  },
) {
  static readonly layer = this.toLayer(
    Effect.map(
      Router.Router,
      (router) =>
        ({ origin }) =>
          Effect.gen(function* () {
            const url = new URL('/actions/sign-out', origin)

            yield* Effect.tryPromise({
              try: (signal) =>
                fetch(url, {
                  method: 'POST',
                  credentials: 'same-origin',
                  signal,
                }),
              catch: () => undefined,
            }).pipe(Effect.ignore)

            yield* router.load(new URL('/', origin).href)

            return Component.noop
          }),
    ),
  )
}

type FlatPaletteItem = Data.TaggedEnum<{
  Result: { readonly href: string }
  Command: { readonly command: PaletteCommand }
}>

const FlatPaletteItem = Data.taggedEnum<FlatPaletteItem>()

const resultGroupHeading = (group: keyof SearchResults): string =>
  Match.value(group).pipe(
    Match.when('audio', () => 'Mixes'),
    Match.when('shows', () => 'Shows'),
    Match.when('posts', () => 'Posts'),
    Match.exhaustive,
  )

const resultGroupGlyph = (group: keyof SearchResults) =>
  Match.value(group).pipe(
    Match.when('shows', () => 'radio' as const),
    Match.when('audio', () => 'disc' as const),
    Match.when('posts', () => 'editorial' as const),
    Match.exhaustive,
  )

const commandGroupOrder: ReadonlyArray<PaletteCommandGroup> = [
  'Account',
  'Create',
  'Navigate',
  'Preferences',
]

const catalogResultHrefs = (results: typeof SearchResults.Type): ReadonlyArray<string> =>
  (['shows', 'audio', 'posts'] satisfies ReadonlyArray<keyof SearchResults>).flatMap((group) =>
    results[group].flatMap((item) => {
      const href = resultHref(item)

      return href ? [href] : []
    }),
  )

const collectPaletteItems = ({
  query,
  commands,
  results,
}: {
  readonly query: string
  readonly commands: ReadonlyArray<PaletteCommand>
  readonly results: typeof SearchResults.Type | null
}): ReadonlyArray<FlatPaletteItem> => {
  const catalogItems: Array<FlatPaletteItem> =
    query.trim() && results
      ? catalogResultHrefs(results).map((href) => FlatPaletteItem.Result({ href }))
      : []

  const commandItems: Array<FlatPaletteItem> = commands.map((command) =>
    FlatPaletteItem.Command({ command }),
  )

  return [...catalogItems, ...commandItems]
}

export const SearchDialogNoDeps = Html.component({
  name: 'SearchDialog',
  props: SearchDialogProps,
  model: Schema.Struct({
    query: Schema.String,
    generation: Schema.Number,
    scopeKey: Schema.String,
    activeIndex: Schema.Number,
    theme: Schema.NullOr(Theme),
  }),
  message: SearchMessage,
  events: SearchDialogEvents,
  restore: false,
  queries: {
    results: {
      query: SearchCatalog,
      debounce: '200 millis',
      args: ({ model, props }) =>
        props.open &&
        props.queryScope.known &&
        model.scopeKey === searchScopeKey(props.queryScope) &&
        model.query.trim()
          ? {
              query: model.query.trim(),
              generation: model.generation,
              queryScope: props.queryScope,
            }
          : undefined,
    },
  },
}).make({
  init: ($) => ({
    query: '',
    generation: 0,
    scopeKey: searchScopeKey($.props.queryScope),
    activeIndex: -1,
    theme: null,
  }),
  subscriptions: ({ props }) => [
    HtmlSubscription.shortcuts([
      { key: 'k', mod: true, whileTyping: true, message: SearchMessage.ToggledSearch() },
      { key: '/', message: SearchMessage.RequestedOpenSearch() },
    ]),
    Subscription.make('ObserveSearchScope', searchScopeKey(props.queryScope), () =>
      Stream.succeed(SearchMessage.ChangedSearchScope({ queryScope: props.queryScope })),
    ),
    ...(!props.open
      ? [
          Subscription.make(
            'ObserveClosedSearch',
            Stream.succeed(SearchMessage.ClosedSearchExternally()),
          ),
        ]
      : []),
  ],
  update: {
    LoadedSearchTheme: ($, { theme }) => $.evolve({ theme }),
    ChangedSearchScope: ($, { queryScope }) => {
      const key = searchScopeKey(queryScope)

      if (key !== searchScopeKey($.props.queryScope) || key === $.model.scopeKey) return $.model

      return $.evolve({
        query: '',
        generation: $.model.generation + 1,
        scopeKey: key,
        activeIndex: -1,
      }).run(Command.interrupt(NavigateSearch))
    },
    ToggledSearch: ($) =>
      $.props.open
        ? $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 }).emit(
            SearchDialogEvents.RequestedClose(),
          )
        : $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 }).emit(
            SearchDialogEvents.RequestedOpen(),
          ),
    RequestedOpenSearch: ($) =>
      $.props.open
        ? $.model
        : $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 }).emit(
            SearchDialogEvents.RequestedOpen(),
          ),
    RequestedCloseSearch: ($) =>
      $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 }).emit(
        SearchDialogEvents.RequestedClose(),
      ),
    ClosedSearchExternally: ($) =>
      $.props.open || (!$.model.query && $.model.activeIndex === -1)
        ? $.model
        : $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 }),
    UpdatedSearchQuery: ($, { query }) =>
      $.props.open &&
      $.props.queryScope.known &&
      $.model.scopeKey === searchScopeKey($.props.queryScope)
        ? $.evolve({ query, activeIndex: -1 })
        : $.model,
    MovedHighlight: ($, { key }) => {
      if (!$.props.open) return $.model
      const scoped = $.model.scopeKey === searchScopeKey($.props.queryScope)
      const query = scoped ? $.model.query : ''

      const commands = filterPaletteCommands(
        buildPaletteCommands({
          principal: $.props.principal ?? null,
          principalKnown: $.props.queryScope.known,
          currentPath: $.props.currentPath ?? '/',
          theme: $.model.theme,
        }),
        query,
      )

      const results =
        scoped &&
        $.props.queryScope.known &&
        query.trim() &&
        Predicate.isTagged($.queries.results, 'Success')
          ? $.queries.results.value
          : null

      const items = collectPaletteItems({ query, commands, results })

      if (items.length === 0) return $.model

      const nextIndex = ListNavigation.target(key, {
        at: $.model.activeIndex,
        last: items.length - 1,
        orientation: 'vertical',
        loop: 'wrap',
      })

      return $.evolve({ activeIndex: nextIndex })
    },
    ClickedCommand: ($, { id }) => {
      if (!$.props.open) return $.model

      const commands = buildPaletteCommands({
        principal: $.props.principal ?? null,
        principalKnown: $.props.queryScope.known,
        currentPath: $.props.currentPath ?? '/',
        theme: $.model.theme,
      })

      const command = commands.find((item) => item.id === id)

      if (!command) return $.model

      return Match.value(command.action).pipe(
        Match.tag('CycleTheme', () => $.run(CycleSearchTheme.make({}))),
        Match.tag('SignOut', () =>
          $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
            .emit(SearchDialogEvents.RequestedClose())
            .run(SignOutFromSearch.make({ origin: $.props.queryScope.origin })),
        ),
        Match.tag('Navigate', ({ href }) =>
          $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
            .emit(SearchDialogEvents.RequestedClose())
            .run(NavigateSearch.make({ href, origin: $.props.queryScope.origin })),
        ),
        Match.exhaustive,
      )
    },
    ClickedSearchResult: ($, { href }) => {
      if (
        !$.props.open ||
        !$.props.queryScope.known ||
        $.model.scopeKey !== searchScopeKey($.props.queryScope) ||
        !Predicate.isTagged($.queries.results, 'Success')
      )
        return $.model
      const result = $.queries.results.value

      if (
        ![...result.shows, ...result.audio, ...result.posts].some(
          (item) => resultHref(item) === href,
        )
      )
        return $.model

      return $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
        .emit(SearchDialogEvents.RequestedClose())
        .run(NavigateSearch.make({ href, origin: $.props.queryScope.origin }))
    },
    SubmittedSearch: ($) => {
      if (!$.props.open) return $.model

      const scoped = $.model.scopeKey === searchScopeKey($.props.queryScope)
      const query = scoped ? $.model.query : ''

      const commands = filterPaletteCommands(
        buildPaletteCommands({
          principal: $.props.principal ?? null,
          principalKnown: $.props.queryScope.known,
          currentPath: $.props.currentPath ?? '/',
          theme: $.model.theme,
        }),
        query,
      )

      const results =
        scoped &&
        $.props.queryScope.known &&
        query.trim() &&
        Predicate.isTagged($.queries.results, 'Success')
          ? $.queries.results.value
          : null

      const items = collectPaletteItems({ query, commands, results })
      const active = $.model.activeIndex >= 0 ? items[$.model.activeIndex] : undefined

      if (active) {
        return Match.value(active).pipe(
          Match.tag('Result', ({ href }) =>
            $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
              .emit(SearchDialogEvents.RequestedClose())
              .run(NavigateSearch.make({ href, origin: $.props.queryScope.origin })),
          ),
          Match.tag('Command', ({ command }) =>
            Match.value(command.action).pipe(
              Match.tag('CycleTheme', () => $.run(CycleSearchTheme.make({}))),
              Match.tag('SignOut', () =>
                $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
                  .emit(SearchDialogEvents.RequestedClose())
                  .run(SignOutFromSearch.make({ origin: $.props.queryScope.origin })),
              ),
              Match.tag('Navigate', ({ href }) =>
                $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
                  .emit(SearchDialogEvents.RequestedClose())
                  .run(NavigateSearch.make({ href, origin: $.props.queryScope.origin })),
              ),
              Match.exhaustive,
            ),
          ),
          Match.exhaustive,
        )
      }

      if (!scoped || !$.props.queryScope.known || !query.trim()) return $.model

      if (results) {
        const href = catalogResultHrefs(results)[0]

        if (href) {
          return $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
            .emit(SearchDialogEvents.RequestedClose())
            .run(NavigateSearch.make({ href, origin: $.props.queryScope.origin }))
        }
      }

      const firstCommand = commands[0]

      if (!firstCommand) return $.model

      return Match.value(firstCommand.action).pipe(
        Match.tag('CycleTheme', () => $.run(CycleSearchTheme.make({}))),
        Match.tag('SignOut', () =>
          $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
            .emit(SearchDialogEvents.RequestedClose())
            .run(SignOutFromSearch.make({ origin: $.props.queryScope.origin })),
        ),
        Match.tag('Navigate', ({ href }) =>
          $.evolve({ query: '', generation: $.model.generation + 1, activeIndex: -1 })
            .emit(SearchDialogEvents.RequestedClose())
            .run(NavigateSearch.make({ href, origin: $.props.queryScope.origin })),
        ),
        Match.exhaustive,
      )
    },
  },
  view: (h, model) => {
    const scoped = model.scopeKey === searchScopeKey(h.props.queryScope)
    const query = scoped ? model.query : ''
    const trimmed = query.trim()
    const principal = h.props.principal ?? null

    const allCommands = buildPaletteCommands({
      principal,
      principalKnown: h.props.queryScope.known,
      currentPath: h.props.currentPath ?? '/',
      theme: model.theme,
    })

    const commands = filterPaletteCommands(allCommands, query)

    const results =
      h.props.open &&
      h.props.queryScope.known &&
      scoped &&
      trimmed &&
      Predicate.isTagged(h.queries.results, 'Success')
        ? h.queries.results.value
        : null

    const catalogGroups = results
      ? (['shows', 'audio', 'posts'] satisfies ReadonlyArray<keyof SearchResults>).flatMap(
          (group) => {
            const entries = results[group].flatMap((item) => {
              const href = resultHref(item)

              return href ? [{ item, href }] : []
            })

            return entries.length > 0 ? [{ group, entries }] : []
          },
        )
      : []

    const commandGroups = commandGroupOrder.flatMap((group) => {
      const entries = commands.filter((command) => command.group === group)

      return entries.length > 0 ? [{ group, entries }] : []
    })

    const isSearching =
      h.props.queryScope.known &&
      scoped &&
      Boolean(trimmed) &&
      Predicate.isTagged(h.queries.results, 'Initial')

    const searchFailed =
      h.props.queryScope.known && scoped && Predicate.isTagged(h.queries.results, 'Failure')

    const noMatches =
      Boolean(trimmed) &&
      !isSearching &&
      !searchFailed &&
      catalogGroups.length === 0 &&
      commandGroups.length === 0

    let flatCursor = 0

    const authStatus = (() => {
      if (!h.props.queryScope.known) {
        return h.span
          .class('search-palette-auth')
          .attr('data-auth-state', 'checking')
          .children(
            h.span.class('search-palette-auth-dot').attr('aria-hidden', 'true'),
            h.span.children('Checking account…'),
          )
      }

      if (!principal) {
        return h.span
          .class('search-palette-auth')
          .attr('data-auth-state', 'anonymous')
          .children(
            h.span.class('search-palette-auth-dot').attr('aria-hidden', 'true'),
            h.span.children('Not signed in'),
          )
      }

      const identity =
        principal.name ?? (principal.username ? `@${principal.username}` : 'Signed in')

      const handle = principal.name && principal.username ? ` @${principal.username}` : ''

      return h.span
        .class('search-palette-auth')
        .attr('data-auth-state', 'authenticated')
        .children(
          h.span.class('search-palette-auth-dot').attr('aria-hidden', 'true'),
          h.span.class('truncate').children(`${identity}${handle}`),
          principal.role && principal.role !== 'user'
            ? h.span.class('search-palette-role').children(principal.role)
            : null,
        )
    })()

    return Dialog(h, {
      props: { open: h.props.open, initialFocus: true },
      onEmit: {
        RequestedOpen: () => SearchMessage.RequestedOpenSearch(),
        RequestedClose: () => SearchMessage.RequestedCloseSearch(),
        Settled: () => undefined,
      },
      view: (dialog) =>
        h.div.children(
          h.props.showTrigger
            ? dialog
                .trigger(h.button.attr('type', 'button').attr('aria-label', 'Search'))
                .children('Search')
            : null,
          dialog.portal(h.dialog.class('overlay-dialog'))?.children(
            dialog.backdrop(h.div.class('overlay-backdrop')),
            dialog.viewport(h.div.class('search-dialog-viewport')).children(
              dialog.popup(h.div.class('search-dialog')).children(
                dialog.title(h.h2.class('sr-only')).children('Search'),
                h.form
                  .attr('role', 'search')
                  .class('search-dialog-form')
                  .on('submit', SearchMessage.SubmittedSearch(), { preventDefault: true })
                  .children(
                    h.span
                      .class('search-dialog-leading')
                      .attr('aria-hidden', 'true')
                      .children(glyph(h, 'search', 'size-4')),
                    h.input
                      .attr('id', 'search-query')
                      .attr('type', 'search')
                      .attr('aria-label', 'Search query')
                      .attr('autocomplete', 'off')
                      .attr('spellcheck', 'false')
                      .attr('placeholder', 'Search shows, mixes, posts, or run a command…')
                      .value(query)
                      .disabled(!h.props.queryScope.known)
                      .on('input', ({ value }) =>
                        SearchMessage.UpdatedSearchQuery({ query: value }),
                      )
                      .on(
                        'keydown',
                        (event) => {
                          if (
                            event.key === 'ArrowDown' ||
                            event.key === 'ArrowUp' ||
                            event.key === 'Home' ||
                            event.key === 'End'
                          )
                            return SearchMessage.MovedHighlight({ key: event.key })

                          return undefined
                        },
                        { preventDefault: true },
                      ),
                    h.kbd.class('search-palette-kbd').children('ESC'),
                    dialog
                      .close(
                        h.button
                          .attr('type', 'button')
                          .attr('aria-label', 'Close search')
                          .class('search-dialog-close'),
                      )
                      .children(glyph(h, 'close', 'size-4')),
                  ),
                h.div.class('search-results').children(
                  isSearching
                    ? h.p
                        .attr('role', 'status')
                        .class('search-palette-status')
                        .children('Searching…')
                    : null,
                  searchFailed
                    ? h.p
                        .attr('role', 'alert')
                        .class('search-palette-alert')
                        .children('Search failed. Try again.')
                    : null,
                  catalogGroups.map(({ group, entries }) =>
                    h.section.class('search-palette-group').children(
                      h.h2.class('search-palette-heading').children(resultGroupHeading(group)),
                      entries.map(({ item, href }) => {
                        const index = flatCursor++
                        const highlighted = model.activeIndex === index

                        return h.a
                          .key(`result:${group}:${item.id}:${href}`)
                          .attr('href', href)
                          .class('search-palette-item')
                          .attr('data-highlighted', highlighted ? 'true' : undefined)
                          .on(
                            'click',
                            (event) =>
                              event.button === 0 &&
                              !event.ctrl &&
                              !event.meta &&
                              !event.shift &&
                              !event.alt
                                ? SearchMessage.ClickedSearchResult({ href })
                                : undefined,
                            { preventDefault: true },
                          )
                          .children(
                            item.thumbnailUrl
                              ? h.img
                                  .attr('src', item.thumbnailUrl)
                                  .attr('alt', '')
                                  .attr('loading', 'lazy')
                                  .class('search-palette-thumb')
                              : h.span
                                  .class('search-palette-icon-box')
                                  .attr('aria-hidden', 'true')
                                  .children(glyph(h, resultGroupGlyph(group), 'size-4')),
                            h.span.class('search-palette-label').children(item.title || item.slug),
                          )
                      }),
                    ),
                  ),
                  commandGroups.map(({ group, entries }) =>
                    h.section.class('search-palette-group').children(
                      h.h2.class('search-palette-heading').children(group),
                      entries.map((command) => {
                        const index = flatCursor++
                        const highlighted = model.activeIndex === index

                        if (Predicate.isTagged(command.action, 'Navigate')) {
                          const { href } = command.action

                          return h.a
                            .key(command.id)
                            .attr('href', href)
                            .class('search-palette-item')
                            .attr('data-highlighted', highlighted ? 'true' : undefined)
                            .on(
                              'click',
                              (event) =>
                                event.button === 0 &&
                                !event.ctrl &&
                                !event.meta &&
                                !event.shift &&
                                !event.alt
                                  ? SearchMessage.ClickedCommand({ id: command.id })
                                  : undefined,
                              { preventDefault: true },
                            )
                            .children(
                              h.span
                                .class('search-palette-icon-box')
                                .attr('aria-hidden', 'true')
                                .children(glyph(h, command.icon, 'size-4')),
                              h.span.class('search-palette-label').children(command.label),
                              command.detail
                                ? h.span.class('search-palette-detail').children(command.detail)
                                : null,
                            )
                        }

                        return h.button
                          .key(command.id)
                          .attr('type', 'button')
                          .class('search-palette-item')
                          .attr('data-highlighted', highlighted ? 'true' : undefined)
                          .on('click', SearchMessage.ClickedCommand({ id: command.id }))
                          .children(
                            h.span
                              .class('search-palette-icon-box')
                              .attr('aria-hidden', 'true')
                              .children(glyph(h, command.icon, 'size-4')),
                            h.span.class('search-palette-label').children(command.label),
                            command.detail
                              ? h.span.class('search-palette-detail').children(command.detail)
                              : null,
                          )
                      }),
                    ),
                  ),
                  noMatches
                    ? h.p.class('search-palette-empty').children(`No matches for “${trimmed}”`)
                    : null,
                ),
                h.footer.class('search-palette-footer').children(
                  authStatus,
                  h.div
                    .class('search-palette-hints')
                    .attr('aria-hidden', 'true')
                    .children(
                      h.span.children(h.kbd.class('search-palette-kbd').children('↑↓'), ' Move'),
                      h.span.children(h.kbd.class('search-palette-kbd').children('↵'), ' Open'),
                      h.span.children(h.kbd.class('search-palette-kbd').children('⌘K'), ' Toggle'),
                    ),
                ),
              ),
            ),
          ),
        ),
    })
  },
})

export const SearchDialog = SearchDialogNoDeps.pipe(
  Component.provide(
    Layer.mergeAll(SearchCatalog.layer, NavigateSearch.layer, SignOutFromSearch.layer),
  ),
)
