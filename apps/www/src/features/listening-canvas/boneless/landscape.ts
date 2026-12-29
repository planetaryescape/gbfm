import type { CanvasSection, CanvasTrack } from '../contracts'

const AREAS = [
  { id: 'accompaniment', title: 'Less drums', x: 2300, y: 1400 },
  { id: 'bass', title: 'More bass', x: 5200, y: 1400 },
  { id: 'voice', title: 'More voice', x: 2300, y: 4300 },
  { id: 'drums', title: 'More drums', x: 5200, y: 4300 },
  { id: 'unmeasured', title: 'Not analysed', x: 7500, y: 1400 },
] as const

const DESCRIPTIONS = {
  accompaniment: 'Drums below 10%, voice below 60%, bass below 30%.',
  bass: 'Bass at least 30%, drums below 10%, voice below 60%.',
  voice: 'Voice at least 60%, drums below 10%.',
  drums: 'Drums at least 10%.',
  unmeasured: 'No stem measurements available.',
}

const areaOf = (track: CanvasTrack) => {
  if (track.source !== 'stems') return 'unmeasured'

  if (track.share.drums >= 10) return 'drums'

  if (track.share.vocals >= 60) return 'voice'

  if (track.share.bass >= 30) return 'bass'

  return 'accompaniment'
}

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

export const arrangeLandscape = (tracks: ReadonlyArray<CanvasTrack>) => {
  const placed: Array<CanvasTrack> = []
  const sections: Array<CanvasSection> = []

  for (const area of AREAS) {
    const members = tracks.filter((track) => areaOf(track) === area.id)

    if (members.length === 0) continue

    const group: Array<CanvasTrack> = []

    for (const [index, track] of members.entries()) {
      const angle = index * 2.399963229728653
      const radius = 290 * Math.sqrt(index + 1)
      group.push({
        ...track,
        area: area.id,
        observation: observation(track),
        x: Math.round(area.x + Math.cos(angle) * radius),
        y: Math.round(area.y + Math.sin(angle) * radius),
      })
    }

    placed.push(...group)
    sections.push({
      area: area.id,
      title: area.title,
      x: Math.min(...group.map((track) => track.x)) - 115,
      y: Math.min(...group.map((track) => track.y)) - 400,
      width: 1100,
      body: [
        `${members.length} tracks. ${DESCRIPTIONS[area.id]} Estimated energy in these excerpts.`,
      ],
    })
  }

  const byId = new Map(placed.map((track) => [track.id, track]))

  return {
    tracks: tracks.map((track) => byId.get(track.id) ?? track),
    sections,
  }
}
