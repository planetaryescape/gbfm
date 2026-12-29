import { expect, test } from 'vitest'

import { FavoriteStatus, TrackFavorite } from '@/favorites/favoriteState'

import { libraryAction } from './libraryAction'

const signedIn = (status: FavoriteStatus) => libraryAction(TrackFavorite.SignedIn({ status }))

test('the menu names what a tap will do', () => {
  expect(signedIn(FavoriteStatus.Ready({ favorite: false })).title).toBe('Save to Library')
  expect(signedIn(FavoriteStatus.Ready({ favorite: true })).title).toBe('Remove from Library')
})

test('a missing or expired session asks for sign-in', () => {
  expect(libraryAction(TrackFavorite.SignedOut()).needsSignIn).toBe(true)
  expect(signedIn(FavoriteStatus.SessionExpired()).needsSignIn).toBe(true)
})

test('a save cannot be repeated while it is running, but can be retried after it fails', () => {
  expect(signedIn(FavoriteStatus.Saving({ favorite: false, target: true })).disabled).toBe(true)
  expect(signedIn(FavoriteStatus.SaveFailed({ favorite: false }))).toEqual({
    title: 'Save to Library',
    disabled: false,
    needsSignIn: false,
  })
})
