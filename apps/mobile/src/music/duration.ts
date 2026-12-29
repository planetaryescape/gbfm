export const minutesLabel = (seconds: number): string =>
  `${Math.max(1, Math.round(seconds / 60))} min`
