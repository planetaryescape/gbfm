import { Data, Effect, type Redacted } from 'effect'

import { signedInApi, type GroupClient, type ShowsApiClient } from './client'

type FollowingClients = {
  readonly favorites: Pick<GroupClient<'favorites'>, 'getMembershipState'>
  readonly shows: Pick<ShowsApiClient, 'subscribeToShow' | 'unsubscribeFromShow'>
}

type FollowingChange = {
  readonly showId: string
  readonly following: boolean
  readonly requestId: string
}

class FollowingNotSaved extends Data.TaggedError('FollowingNotSaved') {}

const REQUEST_TIMEOUT = '15 seconds'

export const changeFollowing = Effect.fn('ShowFollowing.change')(function* (
  { favorites, shows }: FollowingClients,
  { showId, following, requestId }: FollowingChange,
) {
  const state = yield* favorites.getMembershipState({
    params: { targetKind: 'show', targetId: showId },
  })

  if (state.subscribed === following) return following

  const request = {
    params: { id: showId },
    payload: { requestId, expectedRevision: state.revision },
  }

  const result = yield* following
    ? shows.subscribeToShow(request)
    : shows.unsubscribeFromShow(request)

  if (result.targetId !== showId || result.desiredState !== following)
    return yield* new FollowingNotSaved()

  return following
})

export const getFollowing = Effect.fn('ShowFollowing.get')(
  (showId: string, sessionToken: Redacted.Redacted) =>
    signedInApi('favorites', sessionToken).pipe(
      Effect.flatMap((favorites) =>
        favorites.getMembershipState({ params: { targetKind: 'show', targetId: showId } }),
      ),
      Effect.map((state) => state.subscribed === true),
      Effect.timeout(REQUEST_TIMEOUT),
    ),
)

export const saveFollowing = Effect.fn('ShowFollowing.save')(
  (change: FollowingChange, sessionToken: Redacted.Redacted) =>
    Effect.all({
      favorites: signedInApi('favorites', sessionToken),
      shows: signedInApi('shows', sessionToken),
    }).pipe(
      Effect.flatMap((clients) => changeFollowing(clients, change)),
      Effect.timeout(REQUEST_TIMEOUT),
    ),
)
