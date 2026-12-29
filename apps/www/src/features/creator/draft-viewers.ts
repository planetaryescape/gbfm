import { Command, Component, Query, UiSchema } from '@effect/ui'
import { Html } from '@effect/ui/html'
import { DraftPostViewerPage } from '@gbfm/api/post'
import { Effect, Layer, Predicate, Schema } from 'effect'
import { HttpClient, HttpClientResponse } from 'effect/http'

import { SearchAuthors } from './queries'

const viewerPath = (postId: string) => `/api/content/posts/${encodeURIComponent(postId)}/viewers`

const Message = UiSchema.TaggedEnum({
  Toggled: { open: Schema.Boolean },
  Searched: { query: Schema.String },
  Paged: { after: Schema.NullOr(Schema.String) },
  Changed: { viewerId: Schema.String, add: Schema.Boolean },
  Saved: {},
  Failed: {},
})

class ListViewers extends Query.Service<ListViewers>()('creator/ListViewers', {
  args: {
    postId: Schema.String,
    principalId: Schema.String,
    after: Schema.NullOr(Schema.String),
    attempt: Schema.Number,
  },
  success: DraftPostViewerPage,
  error: Schema.String,
  staleTime: 0,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient

      return ({ postId, after }) =>
        client
          .get(`${viewerPath(postId)}${after ? `?after=${encodeURIComponent(after)}` : ''}`)
          .pipe(
            Effect.flatMap(HttpClientResponse.filterStatusOk),
            Effect.flatMap(HttpClientResponse.schemaBodyJson(DraftPostViewerPage)),
            Effect.mapError(() => 'Could not load draft viewers.'),
          )
    }),
  )
}

class ChangeViewer extends Command.Service<ChangeViewer>()('creator/ChangeViewer', {
  args: { postId: Schema.String, viewerId: Schema.String, add: Schema.Boolean },
  success: Message,
}) {
  static readonly layer = this.toLayer(
    Effect.gen(function* () {
      const client = yield* HttpClient.HttpClient

      return ({ postId, viewerId, add }) => {
        const path = `${viewerPath(postId)}/${encodeURIComponent(viewerId)}`

        return (add ? client.put(path) : client.del(path)).pipe(
          Effect.flatMap(HttpClientResponse.filterStatusOk),
          Effect.match({ onSuccess: Message.Saved, onFailure: Message.Failed }),
        )
      }
    }),
  )
}

const label = (account: {
  readonly id: string
  readonly name: string | null
  readonly username: string | null
}) => {
  if (account.name && account.username) return `${account.name} (@${account.username})`

  return account.name || account.username || account.id
}

const Definition = Html.component({
  name: 'DraftViewers',
  props: Schema.Struct({
    postId: Schema.String,
    principalId: Schema.String,
    slug: Schema.String,
    creatorIds: Schema.Array(Schema.String),
  }),
  model: Schema.Struct({
    open: Schema.Boolean,
    query: Schema.String,
    after: Schema.NullOr(Schema.String),
    attempt: Schema.Number,
    saving: Schema.Boolean,
    status: Schema.Literals(['idle', 'saved', 'failed']),
  }),
  message: Message,
  queries: {
    viewers: {
      query: ListViewers,
      args: ({ props, model }) =>
        model.open
          ? {
              postId: props.postId,
              principalId: props.principalId,
              after: model.after,
              attempt: model.attempt,
            }
          : undefined,
    },
    accounts: {
      query: SearchAuthors,
      debounce: '300 millis',
      args: ({ props, model }) =>
        model.open && model.query.trim()
          ? { query: model.query.trim(), principalId: props.principalId, attempt: 0 }
          : undefined,
    },
  },
})

export const DraftViewers = Definition.make({
  init: () => ({ open: false, query: '', after: null, attempt: 0, saving: false, status: 'idle' }),
  update: {
    Toggled: ($, { open }) => $.evolve({ open, attempt: (value) => value + 1 }),
    Searched: ($, { query }) => $.evolve({ query }),
    Paged: ($, { after }) => $.evolve({ after, attempt: (value) => value + 1 }),
    Changed: ($, { viewerId, add }) =>
      $.model.saving
        ? $.model
        : $.evolve({ saving: true, status: 'idle' }).run(
            ChangeViewer.make({ postId: $.props.postId, viewerId, add }),
          ),
    Saved: ($) =>
      $.evolve({
        attempt: (value) => value + 1,
        after: null,
        saving: false,
        status: 'saved',
        query: '',
      }),
    Failed: ($) => $.evolve({ saving: false, status: 'failed' }),
  },
  view: (h, model) => {
    const list = h.queries.viewers
    const accounts = h.queries.accounts
    const page = Predicate.isTagged(list, 'Success') ? list.value : null
    const viewers = page?.viewers ?? []
    const excluded = new Set([...h.props.creatorIds, ...viewers.map(({ id }) => id)])

    const button = (text: string, message: typeof Message.Type) =>
      h.button.attr('type', 'button').disabled(model.saving).on('click', message).children(text)

    return h.details
      .on('toggle', ({ open }) => Message.Toggled({ open }))
      .children(
        h.summary('People who can view'),
        h.p('Viewers must sign in. They cannot edit this draft and do not get a byline.'),
        h.a
          .attr('href', `/editorial/${encodeURIComponent(h.props.slug)}`)
          .children('Open draft link'),
        Predicate.isTagged(list, 'Failure') &&
          h.p
            .attr('role', 'alert')
            .children(
              'Could not load draft viewers. ',
              button('Retry', Message.Paged({ after: model.after })),
            ),
        page && !viewers.length && h.p('No viewers on this page.'),
        viewers.length > 0 &&
          h.ul.children(
            viewers.map((viewer) =>
              h.li
                .key(viewer.id)
                .children(
                  label(viewer),
                  ' ',
                  button(
                    `Remove ${label(viewer)}`,
                    Message.Changed({ viewerId: viewer.id, add: false }),
                  ),
                ),
            ),
          ),
        model.after && button('First page', Message.Paged({ after: null })),
        page?.next && button('Next page', Message.Paged({ after: page.next })),
        h.label.children(
          'Find a person by name or handle',
          h.input
            .attr('type', 'search')
            .value(model.query)
            .on('input', ({ value }) => Message.Searched({ query: value })),
        ),
        Predicate.isTagged(accounts, 'Failure') &&
          h.p.attr('role', 'alert').children('Could not search people.'),
        Predicate.isTagged(accounts, 'Success') &&
          h.ul.children(
            accounts.value
              .filter(({ id }) => !excluded.has(id))
              .map((account) =>
                h.li
                  .key(account.id)
                  .children(
                    button(
                      `Add ${label(account)}`,
                      Message.Changed({ viewerId: account.id, add: true }),
                    ),
                  ),
              ),
          ),
        model.status === 'saved' && h.p.attr('role', 'status').children('Draft viewers updated.'),
        model.status === 'failed' &&
          h.p.attr('role', 'alert').children('Could not update draft viewers.'),
      )
  },
}).pipe(Component.provide(Layer.mergeAll(ListViewers.layer, ChangeViewer.layer)))
