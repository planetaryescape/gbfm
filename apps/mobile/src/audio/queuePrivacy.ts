import {
  createAudioStorage,
  PlayerStorage,
  type AudioStorageAdapter,
  type PersistedQueueType,
} from '@gbfm/player'
import { Effect, Layer } from 'effect'

import { isPrivateAudio } from './privateAudio'

export const publicQueue = (queue: PersistedQueueType, privateIds: ReadonlySet<string>) => {
  const tracks = queue.tracks.filter(
    (track) => !privateIds.has(track.id) && !isPrivateAudio(track.url),
  )

  const current = queue.tracks[queue.currentIndex]
  const currentIndex = current ? tracks.findIndex((track) => track.id === current.id) : -1

  return { tracks, currentIndex }
}

export const privateSafePlayerStorage = (
  adapter: AudioStorageAdapter,
  privateIds: ReadonlySet<string>,
) =>
  Layer.sync(PlayerStorage, () => {
    const storage = createAudioStorage(adapter)

    return {
      ...storage,
      loadQueue: storage
        .loadQueue()
        .pipe(Effect.map((queue) => (queue ? publicQueue(queue, privateIds) : null))),
      loadVolume: storage.loadVolume(),
      saveQueue: (queue) => storage.saveQueue(publicQueue(queue, privateIds)),
      loadPosition: (id) => (privateIds.has(id) ? Effect.succeed(null) : storage.loadPosition(id)),
      savePosition: (id, position) =>
        privateIds.has(id) ? Effect.void : storage.savePosition(id, position),
      clearPosition: (id) => (privateIds.has(id) ? Effect.void : storage.clearPosition(id)),
      recordPlay: (id) => (privateIds.has(id) ? Effect.void : storage.recordPlay(id)),
      isWithinDedupWindow: (id) =>
        privateIds.has(id) ? Effect.succeed(false) : storage.isWithinDedupWindow(id),
    }
  })
