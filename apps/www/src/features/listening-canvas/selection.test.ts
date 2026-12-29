import { Story } from '@effect/ui/testing'
import { assert, it } from '@effect/vitest'
import { Effect } from 'effect'

import { SpotifyProvider } from '../spotify/provider'
import type { CanvasPlaylistTrack } from './contracts'
import { ListeningCanvas, ListeningCanvasMessage } from './index'

const tracks: ReadonlyArray<CanvasPlaylistTrack> = [
  {
    id: '01',
    title: 'First',
    artist: 'Artist A',
    spotify: 'https://open.spotify.com/track/1111111111111111111111',
  },
  {
    id: '03',
    title: 'Second',
    artist: 'Artist B',
    spotify: 'https://open.spotify.com/track/2222222222222222222222',
  },
  {
    id: '06',
    title: 'Third',
    artist: 'Artist C',
    spotify: 'https://open.spotify.com/track/3333333333333333333333',
  },
]

const props = {
  name: 'boneless',
  mediaBase: '/canvas-media',
  identity: 'alice',
  contentId: 'post-1',
  title: 'Boneless',
}

const makeStorage = (initial: Record<string, string> = {}) => {
  const values = new Map(Object.entries(initial))

  return {
    values,
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => {
      values.set(key, value)
    },
    removeItem: (key: string) => {
      values.delete(key)
    },
  }
}

const withStorage = <A, E, R>(
  storage: ReturnType<typeof makeStorage>,
  effect: Effect.Effect<A, E, R>,
): Effect.Effect<A, E, R> =>
  Effect.acquireUseRelease(
    Effect.sync(() => {
      const previous = Object.getOwnPropertyDescriptor(globalThis, 'localStorage')

      Object.defineProperty(globalThis, 'localStorage', { configurable: true, value: storage })

      return previous
    }),
    () => effect,
    (previous) =>
      Effect.sync(() => {
        if (previous) Object.defineProperty(globalThis, 'localStorage', previous)
        else Reflect.deleteProperty(globalThis, 'localStorage')
      }),
  )

it.effect('restores, orders and persists selections for the current user and content', () => {
  const storage = makeStorage()

  return withStorage(
    storage,
    Effect.gen(function* () {
      const story = yield* Story.make(ListeningCanvas, props)
      const scope = 'boneless:alice:post-1'

      story
        .shared(SpotifyProvider, {
          identity: 'alice',
          interactive: true,
          revision: 0,
          busy: false,
          target: null,
          notice: '',
          recovery: undefined,
          toast: null,
          devicesState: null,
          browser: null,
          failed: false,
          operationAction: null,
          playlists: null,
          playlistSnapshot: null,
          playlistUncertain: [],
          playlistNotice: '',
          playlistFailed: false,
        })
        .send(ListeningCanvasMessage.CanvasLoaded({ tracks: [...tracks] }))
        .send(ListeningCanvasMessage.RestoredPlaylist({ scope, ids: ['03', 'unknown', '01'] }))

      assert.deepEqual(story.model.selectedIds, ['03', '01'])

      story.send(ListeningCanvasMessage.ToggledTrack({ id: '06' }))

      assert.deepEqual(story.model.selectedIds, ['03', '01', '06'])
      assert.equal(
        storage.values.get('gbfm:canvas:boneless:post-1:alice:playlist'),
        JSON.stringify(['03', '01', '06']),
      )

      story.send(ListeningCanvasMessage.ChangedSelection({ ids: ['01', '03'] }))

      assert.deepEqual(story.model.selectedIds, ['01', '03'])
      assert.equal(
        storage.values.get('gbfm:canvas:boneless:post-1:alice:playlist'),
        JSON.stringify(['01', '03']),
      )
    }),
  )
})
