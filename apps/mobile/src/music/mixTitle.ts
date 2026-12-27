export type MixTitle = {
  readonly number: number | null
  readonly title: string
}

const NUMBERED = /^gb\s*#\s*(\d+)\s*(?:[-–—:]\s*)?(.*)$/i

const SERIES_PREFIX = /^transmission\s+\d+\s*[:–—-]\s*(.+)$/i

const capitalise = (value: string) => value.charAt(0).toUpperCase() + value.slice(1)

const tidy = (value: string) => value.trim().replace(/(?<!\.)\.$/, '')

const calmCase = (value: string) =>
  value === value.toUpperCase()
    ? value.toLowerCase().replace(/(^|\s)\S/g, (c) => c.toUpperCase())
    : value

export const parseMixTitle = (raw: string): MixTitle => {
  const trimmed = raw.trim()
  const numbered = NUMBERED.exec(trimmed)

  if (numbered) {
    const name = tidy(numbered[2] ?? '')

    return {
      number: Number(numbered[1]),
      title: name ? capitalise(name) : `gb#${numbered[1]}`,
    }
  }

  const series = SERIES_PREFIX.exec(trimmed)

  return { number: null, title: series?.[1] ? calmCase(tidy(series[1])) : trimmed }
}
