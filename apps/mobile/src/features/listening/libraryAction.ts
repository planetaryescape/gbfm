import { FavoriteStatus, TrackFavorite } from '@/favorites/favoriteState'

export type LibraryAction = {
  readonly title: string
  readonly disabled: boolean
  readonly needsSignIn: boolean
}

const ready = (title: string): LibraryAction => ({ title, disabled: false, needsSignIn: false })

const blocked = (title: string): LibraryAction => ({ title, disabled: true, needsSignIn: false })

const signIn: LibraryAction = { title: 'Save to Library', disabled: false, needsSignIn: true }

const change = ({ favorite }: { readonly favorite: boolean }) =>
  ready(favorite ? 'Remove from Library' : 'Save to Library')

export const libraryAction = (favorite: TrackFavorite): LibraryAction =>
  TrackFavorite.$match(favorite, {
    SignedOut: () => signIn,
    SignedIn: ({ status }) =>
      FavoriteStatus.$match(status, {
        Loading: () => blocked('Save to Library'),
        Ready: change,
        SaveFailed: change,
        Saving: ({ target }) => blocked(target ? 'Saving to Library' : 'Removing from Library'),
        LoadFailed: () => ready('Check Library again'),
        Unavailable: () => blocked('Save to Library'),
        SessionExpired: () => signIn,
      }),
  })
