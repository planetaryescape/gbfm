import type { FavoriteWithContent } from '@gbfm/api/favorites'
import { Effect, Option, Predicate, Stream, type Redacted } from 'effect'

import { signedInApi, type GroupClient } from './client'
import { libraryRequest, type LibraryError } from './libraryRequest'

type Favorite = typeof FavoriteWithContent.Type

export type SavedAudio = NonNullable<Favorite['audio']>

export type FollowedShow = NonNullable<Favorite['show']>

export type SavedMusic = {
  readonly mixes: ReadonlyArray<SavedAudio>
  readonly otherAudio: ReadonlyArray<SavedAudio>
  readonly shows: ReadonlyArray<FollowedShow> | null
}

type FavoritesClient = Pick<GroupClient<'favorites'>, 'getFavorites' | 'getMembershipState'>

const pageSize = 100

const loadFavorites = (client: FavoritesClient) =>
  Stream.paginate(0, (offset) =>
    client.getFavorites({ query: { limit: pageSize, offset } }).pipe(
      Effect.map(({ favorites }) => {
        const page: readonly [typeof favorites, Option.Option<number>] = [
          favorites,
          favorites.length < pageSize ? Option.none() : Option.some(offset + favorites.length),
        ]

        return page
      }),
    ),
  ).pipe(Stream.runCollect)

const isFollowed = (client: FavoritesClient, show: FollowedShow) =>
  libraryRequest(
    client.getMembershipState({ params: { targetKind: 'show', targetId: show.id } }),
  ).pipe(
    Effect.map(({ subscribed }) => subscribed === true),
    Effect.catchTag('LibraryItemMissing', () => Effect.succeed(false)),
  )

/** Following a show also saves it, but unfollowing keeps it saved, so each saved show is checked. */
const loadFollowedShows = (client: FavoritesClient, saved: ReadonlyArray<FollowedShow>) =>
  Effect.filter(saved, (show) => isFollowed(client, show), { concurrency: 4 }).pipe(
    Effect.catch((error): Effect.Effect<null, LibraryError> =>
      Predicate.isTagged(error, 'LibrarySessionExpired')
        ? Effect.fail(error)
        : Effect.succeed(null),
    ),
  )

export const loadSavedMusicWith = Effect.fn('SavedMusic.load')(function* (client: FavoritesClient) {
  const favorites = yield* libraryRequest(loadFavorites(client))
  const audio = favorites.flatMap((favorite) => favorite.audio ?? [])
  const savedShows = favorites.flatMap((favorite) => favorite.show ?? [])

  const saved: SavedMusic = {
    mixes: audio.filter((item) => item.type === 'mix'),
    otherAudio: audio.filter((item) => item.type !== 'mix'),
    shows: yield* loadFollowedShows(client, savedShows),
  }

  return saved
})

export const loadSavedMusic = (token: Redacted.Redacted) =>
  libraryRequest(signedInApi('favorites', token)).pipe(Effect.flatMap(loadSavedMusicWith))
