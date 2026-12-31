import type { CanvasSection, CanvasTrack } from '../contracts'

export const DRUM_ENERGY_AXIS = { left: 1400, right: 7000, min: 0, max: 100 } as const

export const drumEnergyX = (share: number) => {
  const { left, right, min, max } = DRUM_ENERGY_AXIS
  const clamped = Math.max(min, Math.min(max, share))

  return Math.round(left + (right - left) * Math.sqrt((clamped - min) / (max - min)))
}

const TOP = 600

const DEEPEST = 6900

const COVER_ROOM = 250

const ROW_ROOM = 410

const UNMEASURED_LEFT = 7600

const UNMEASURED_COLUMNS = 8

const observation = (track: CanvasTrack) => {
  if (track.source !== 'stems') return ''

  const { drums, bass, vocals, other } = track.share
  const first = `Drum stem: ${drums.toFixed(1)}%.`

  if (bass >= vocals && bass >= other && bass >= drums)
    return `${first} Bass has the largest share.`

  if (vocals >= other && vocals >= drums) return `${first} Voice has the largest share.`

  if (other >= drums) return `${first} Other instruments have the largest share.`

  return `${first} Drums have the largest share.`
}

const placeMeasured = (tracks: ReadonlyArray<CanvasTrack>) => {
  const laneEnds: Array<number> = []

  const lanes = [...tracks]
    .sort((left, right) => left.share.drums - right.share.drums)
    .map((track) => {
      const x = drumEnergyX(track.share.drums)
      const free = laneEnds.findIndex((end) => x - end >= COVER_ROOM)
      const lane = free === -1 ? laneEnds.length : free
      laneEnds[lane] = x

      return { track, x, lane }
    })

  const pitch = Math.min(ROW_ROOM, (DEEPEST - TOP) / Math.max(1, laneEnds.length - 1))

  return lanes.map(({ track, x, lane }) => ({
    ...track,
    area: 'drum-energy',
    observation: observation(track),
    x,
    y: Math.round(TOP + lane * pitch),
  }))
}

const placeUnmeasured = (tracks: ReadonlyArray<CanvasTrack>) =>
  tracks.map((track, index) => ({
    ...track,
    area: 'unmeasured',
    observation: '',
    x: UNMEASURED_LEFT + (index % UNMEASURED_COLUMNS) * COVER_ROOM,
    y: TOP + Math.floor(index / UNMEASURED_COLUMNS) * ROW_ROOM,
  }))

const heading = (area: string, title: string, left: number, body: string): CanvasSection => ({
  area,
  title,
  x: left - 115,
  y: TOP - 400,
  width: 1100,
  body: [body],
})

export const arrangeLandscape = (tracks: ReadonlyArray<CanvasTrack>) => {
  const measured = placeMeasured(tracks.filter((track) => track.source === 'stems'))
  const unmeasured = placeUnmeasured(tracks.filter((track) => track.source !== 'stems'))
  const byId = new Map([...measured, ...unmeasured].map((track) => [track.id, track]))
  const sections: Array<CanvasSection> = []

  if (measured.length > 0) {
    sections.push(
      heading(
        'drum-energy',
        'Drum energy',
        DRUM_ENERGY_AXIS.left,
        'Fewer drums on the left, more on the right.',
      ),
    )
  }

  if (unmeasured.length > 0) {
    sections.push(
      heading('unmeasured', 'Not analysed', UNMEASURED_LEFT, 'No drum measurements yet.'),
    )
  }

  return {
    tracks: tracks.map((track) => byId.get(track.id) ?? track),
    sections,
  }
}
