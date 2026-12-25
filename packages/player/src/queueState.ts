import { Data } from 'effect'

import type { PersistedQueueType, QueueTrackType } from './persistedQueue'

export type QueueAction =
  | { readonly _tag: 'enqueue'; readonly track: QueueTrackType; readonly at?: number }
  | {
      readonly _tag: 'enqueueAll'
      readonly tracks: ReadonlyArray<QueueTrackType>
      readonly at?: number
    }
  | { readonly _tag: 'playNow'; readonly track: QueueTrackType }
  | { readonly _tag: 'playAll'; readonly tracks: ReadonlyArray<QueueTrackType> }
  | { readonly _tag: 'playIndex'; readonly index: number }
  | { readonly _tag: 'remove'; readonly index: number }
  | { readonly _tag: 'reorder'; readonly from: number; readonly to: number }
  | { readonly _tag: 'clear' }
  | {
      readonly _tag: 'repairCreators'
      readonly track: QueueTrackType
      readonly creators: NonNullable<QueueTrackType['creators']>
    }
  | {
      readonly _tag: 'refreshTrack'
      readonly track: QueueTrackType
    }

export const QueueAction = Data.taggedEnum<QueueAction>()

const mergeTrackMetadata = (
  existing: QueueTrackType,
  incoming: QueueTrackType,
): QueueTrackType => ({
  ...existing,
  ...incoming,
  creators:
    incoming.creators !== undefined && incoming.creators.length > 0
      ? incoming.creators
      : existing.creators,
  tracklist:
    incoming.tracklist !== undefined && incoming.tracklist.length > 0
      ? incoming.tracklist
      : existing.tracklist,
})

const sameTrackMetadata = (a: QueueTrackType, b: QueueTrackType): boolean =>
  a.title === b.title &&
  a.slug === b.slug &&
  a.url === b.url &&
  a.thumbnailUrl === b.thumbnailUrl &&
  a.type === b.type &&
  JSON.stringify(a.creators ?? null) === JSON.stringify(b.creators ?? null) &&
  JSON.stringify(a.tracklist ?? null) === JSON.stringify(b.tracklist ?? null)

export const initialQueueState: PersistedQueueType = { tracks: [], currentIndex: -1 }

const clampIndex = (tracks: ReadonlyArray<QueueTrackType>, index: number) =>
  tracks.length === 0 ? -1 : Math.max(0, Math.min(index, tracks.length - 1))

export const reduceQueue = (
  state: Readonly<PersistedQueueType>,
  action: QueueAction,
): PersistedQueueType => {
  return QueueAction.$match(action, {
    enqueue: (action) => {
      const existing = state.tracks.findIndex((track) => track.id === action.track.id)

      if (existing !== -1) return state
      const at = Math.max(0, Math.min(action.at ?? state.tracks.length, state.tracks.length))
      const tracks = [...state.tracks.slice(0, at), action.track, ...state.tracks.slice(at)]
      const currentIndex = state.currentIndex >= at ? state.currentIndex + 1 : state.currentIndex

      return { tracks, currentIndex }
    },

    enqueueAll: (action) => {
      const knownIds = new Set(state.tracks.map((track) => track.id))

      const filtered = action.tracks.filter((track) => {
        if (knownIds.has(track.id)) return false
        knownIds.add(track.id)

        return true
      })

      if (filtered.length === 0) return state
      const at = Math.max(0, Math.min(action.at ?? state.tracks.length, state.tracks.length))
      const tracks = [...state.tracks.slice(0, at), ...filtered, ...state.tracks.slice(at)]

      const currentIndex =
        state.currentIndex >= at ? state.currentIndex + filtered.length : state.currentIndex

      return { tracks, currentIndex }
    },

    playNow: (action) => {
      const existing = state.tracks.findIndex((track) => track.id === action.track.id)

      if (existing === -1) return { tracks: [action.track, ...state.tracks], currentIndex: 0 }

      const current = state.tracks[existing]
      const merged = current ? mergeTrackMetadata(current, action.track) : action.track

      const tracks =
        current && sameTrackMetadata(current, merged)
          ? state.tracks
          : state.tracks.map((entry, index) => (index === existing ? merged : entry))

      return { tracks, currentIndex: existing }
    },

    playAll: (action) => {
      const ids = new Set<string>()

      const tracks = action.tracks.filter((track) => {
        if (ids.has(track.id)) return false
        ids.add(track.id)

        return true
      })

      return tracks.length === 0 ? initialQueueState : { tracks, currentIndex: 0 }
    },

    playIndex: (action) => ({
      ...state,
      currentIndex: clampIndex(state.tracks, action.index),
    }),

    remove: (action) => {
      if (action.index < 0 || action.index >= state.tracks.length) return state

      const tracks = [
        ...state.tracks.slice(0, action.index),
        ...state.tracks.slice(action.index + 1),
      ]

      let currentIndex = state.currentIndex

      if (tracks.length === 0) currentIndex = -1
      else if (action.index < currentIndex) currentIndex -= 1
      else if (action.index === currentIndex) currentIndex = clampIndex(tracks, currentIndex)

      return { tracks, currentIndex }
    },

    reorder: (action) => {
      if (
        action.from === action.to ||
        action.from < 0 ||
        action.from >= state.tracks.length ||
        action.to < 0 ||
        action.to >= state.tracks.length
      ) {
        return state
      }

      const tracks = [...state.tracks]
      const [moved] = tracks.splice(action.from, 1)

      if (!moved) return state

      tracks.splice(action.to, 0, moved)
      const currentId = state.tracks[state.currentIndex]?.id
      const currentIndex = currentId ? tracks.findIndex((track) => track.id === currentId) : -1

      return { tracks, currentIndex }
    },

    clear: () => initialQueueState,
    repairCreators: ({ track, creators }) => {
      if (!state.tracks.includes(track)) return state

      return {
        ...state,
        tracks: state.tracks.map((entry) => (entry === track ? { ...entry, creators } : entry)),
      }
    },
    refreshTrack: ({ track }) => {
      const index = state.tracks.findIndex((entry) => entry.id === track.id)

      if (index === -1) return state
      const existing = state.tracks[index]

      if (!existing) return state
      const merged = mergeTrackMetadata(existing, track)

      if (sameTrackMetadata(existing, merged)) return state

      return {
        ...state,
        tracks: state.tracks.map((entry, idx) => (idx === index ? merged : entry)),
      }
    },
  })
}

export const mergeHydratedQueue = (
  stored: Readonly<PersistedQueueType>,
  pending: ReadonlyArray<QueueAction>,
): PersistedQueueType => pending.reduce(reduceQueue, stored)
