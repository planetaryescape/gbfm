export const canSeekTrackTimestamp = (timestamp: number | undefined, duration: number): boolean =>
  timestamp !== undefined &&
  Number.isFinite(timestamp) &&
  timestamp >= 0 &&
  Number.isFinite(duration) &&
  duration > 0 &&
  timestamp <= duration
