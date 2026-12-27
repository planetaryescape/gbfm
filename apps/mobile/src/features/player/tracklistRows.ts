import type { TracklistEntryValue } from '@gbfm/rich-content/tracklist'

export const tracklistRows = (tracks: ReadonlyArray<TracklistEntryValue>) => {
  const occurrences = new Map<string, number>()

  return tracks.map((entry) => {
    const identity = JSON.stringify([
      entry.title,
      entry.artist ?? null,
      entry.timestamp ?? null,
      entry.links ?? [],
    ])

    const occurrence = occurrences.get(identity) ?? 0
    occurrences.set(identity, occurrence + 1)

    return { entry, key: `${identity}:${occurrence}` }
  })
}
