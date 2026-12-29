import { FavoriteStatus, TrackFavorite } from '@/favorites/favoriteState'

type SaveAction = { readonly title: string; readonly disabled: boolean }

const enabled = (title: string): SaveAction => ({ title, disabled: false })

const blocked = (title: string): SaveAction => ({ title, disabled: true })

export const saveActionFor = (favorite: TrackFavorite): SaveAction =>
  TrackFavorite.$match(favorite, {
    SignedOut: () => enabled('Save to Library'),
    SignedIn: ({ status }) =>
      FavoriteStatus.$match(status, {
        Loading: () => blocked('Save to Library'),
        Ready: ({ favorite }) => enabled(favorite ? 'Remove from Library' : 'Save to Library'),
        Saving: ({ target }) => blocked(target ? 'Saving to Library' : 'Removing from Library'),
        SaveFailed: ({ favorite }) =>
          enabled(favorite ? 'Try removing from Library again' : 'Try saving to Library again'),
        LoadFailed: () => enabled('Check Library again'),
        Unavailable: () => blocked("Can't be saved"),
        SessionExpired: () => enabled('Sign in again to save'),
      }),
  })

export const needsSignIn = (favorite: TrackFavorite): boolean =>
  TrackFavorite.$is('SignedOut')(favorite) || FavoriteStatus.$is('SessionExpired')(favorite.status)
