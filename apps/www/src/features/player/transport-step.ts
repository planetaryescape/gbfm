import type { QueueTracklistEntryType } from '@gbfm/player'

import { PlayerProviderMessage } from './domain'

const JUMP_SECONDS = 30

const RESTART_AFTER_SECONDS = 3

const chapterStarts = (tracklist: ReadonlyArray<QueueTracklistEntryType> | undefined) =>
  (tracklist ?? [])
    .flatMap(({ timestamp }) => (timestamp === undefined ? [] : [timestamp]))
    .sort((a, b) => a - b)

export const transportStep = (options: {
  readonly tracklist: ReadonlyArray<QueueTracklistEntryType> | undefined
  readonly time: number
  readonly direction: -1 | 1
  readonly queue: boolean
}) => {
  const { tracklist, time, direction, queue } = options
  const back = direction === -1

  if (queue) {
    const label = back ? 'Previous in queue' : 'Next in queue'

    return {
      label,
      title: label,
      message: back
        ? PlayerProviderMessage.RequestedPrevious()
        : PlayerProviderMessage.RequestedNext(),
    }
  }

  const starts = chapterStarts(tracklist)
  const hint = back ? 'hold Shift for previous in queue' : 'hold Shift for next in queue'

  if (starts.length === 0) {
    const label = `${back ? 'Back' : 'Forward'} ${JUMP_SECONDS} seconds`

    return {
      label,
      title: `${label} (${hint})`,
      message: PlayerProviderMessage.RequestedJump({ seconds: direction * JUMP_SECONDS }),
    }
  }

  const label = back ? 'Previous track in mix' : 'Next track in mix'

  const seconds = back
    ? (starts.findLast((start) => start < time - RESTART_AFTER_SECONDS) ?? 0)
    : starts.find((start) => start > time + 0.5)

  return {
    label,
    title: `${label} (${hint})`,
    message: seconds === undefined ? null : PlayerProviderMessage.RequestedSeek({ seconds }),
  }
}
