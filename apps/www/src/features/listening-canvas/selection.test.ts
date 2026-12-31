import { Story } from '@effect/ui/testing'
import { assert, it } from '@effect/vitest'
import { Effect } from 'effect'

import { SpotifyProvider } from '../spotify/provider'
import type { CanvasPlaylistTrack } from './contracts'
import { ListeningCanvas, ListeningCanvasMessage } from './index'

const firstRecording = 'spotify:track:1111111111111111111111'

const secondRecording = 'spotify:track:2222222222222222222222'

const thirdRecording = 'spotify:track:3333333333333333333333'

const tracks: ReadonlyArray<CanvasPlaylistTrack> = [
  {
    id: '01',
    recordingId: firstRecording,
    aliases: [firstRecording, '01'],
    title: 'First',
    artist: 'Artist A',
    spotify: 'https://open.spotify.com/track/1111111111111111111111',
  },
  {
    id: '03',
    recordingId: secondRecording,
    aliases: [secondRecording, '03'],
    title: 'Second',
    artist: 'Artist B',
    spotify: 'https://open.spotify.com/track/2222222222222222222222',
  },
  {
    id: '06',
    recordingId: thirdRecording,
    aliases: [thirdRecording, '06'],
    title: 'Third',
    artist: 'Artist C',
    spotify: 'https://open.spotify.com/track/3333333333333333333333',
  },
]

const props = {
  textHref: '/editorial/post-1?layout=text',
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

const sharedSpotify = {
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
}

it.effect('restores, orders and persists canonical recording selections', () => {
  const storage = makeStorage()

  return withStorage(
    storage,
    Effect.gen(function* () {
      const story = yield* Story.make(ListeningCanvas, props)
      const scope = 'boneless:alice:post-1'

      story
        .shared(SpotifyProvider, sharedSpotify)
        .send(ListeningCanvasMessage.CanvasLoaded({ tracks: [...tracks] }))
        .send(
          ListeningCanvasMessage.RestoredPlaylist({
            scope,
            recordingIds: ['03', 'unknown', '01'],
          }),
        )

      assert.deepEqual(story.model.selectedRecordingIds, [secondRecording, firstRecording])
      assert.equal(
        storage.values.get('gbfm:canvas:boneless:post-1:alice:playlist'),
        JSON.stringify([secondRecording, firstRecording]),
      )

      story.send(ListeningCanvasMessage.ToggledTrack({ recordingId: thirdRecording }))

      assert.deepEqual(story.model.selectedRecordingIds, [
        secondRecording,
        firstRecording,
        thirdRecording,
      ])
      assert.equal(
        storage.values.get('gbfm:canvas:boneless:post-1:alice:playlist'),
        JSON.stringify([secondRecording, firstRecording, thirdRecording]),
      )

      story.send(
        ListeningCanvasMessage.ChangedSelection({
          recordingIds: [firstRecording, secondRecording],
        }),
      )

      assert.deepEqual(story.model.selectedRecordingIds, [firstRecording, secondRecording])
      assert.equal(
        storage.values.get('gbfm:canvas:boneless:post-1:alice:playlist'),
        JSON.stringify([firstRecording, secondRecording]),
      )
    }),
  )
})
