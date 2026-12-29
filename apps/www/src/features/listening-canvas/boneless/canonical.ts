import type {
  CanvasDefinition,
  CanvasPlaylistSnapshot,
  CanvasPlaylistSnapshotTrack,
  CanvasPresentation,
  CanvasSection,
  CanvasTrack,
} from '../contracts'

const COLUMNS = 8

const START_X = 1250

const START_Y = 560

const COLUMN_GAP = 380

const ROW_GAP = 340

const NO_SHARE = { drums: 0, bass: 0, vocals: 0, other: 0 }

const NOTES = new Map<string, string>([
  ['75c2aa7d-2d29-450e-8fd5-d441498c6147', 'this curation would be incomplete without EAST 💀'],
])

const PALETTE: ReadonlyArray<readonly [number, number, number]> = [
  [112, 86, 70],
  [78, 96, 112],
  [120, 104, 74],
  [96, 96, 104],
  [104, 74, 70],
  [84, 108, 92],
  [130, 114, 96],
  [72, 84, 104],
  [126, 92, 88],
  [88, 108, 120],
  [110, 98, 80],
  [76, 94, 88],
  [118, 106, 112],
  [94, 82, 68],
  [80, 88, 96],
]

const linkUrl = (track: CanvasPlaylistSnapshotTrack, platform: string) =>
  track.links.find((link) => link.platform === platform)?.url

const trackFromSnapshot = (
  track: CanvasPlaylistSnapshotTrack,
  index: number,
  presentation: CanvasPresentation | undefined,
): CanvasTrack => {
  const column = index % COLUMNS
  const row = Math.floor(index / COLUMNS)
  const spotify = linkUrl(track, 'spotify') ?? ''
  const apple = linkUrl(track, 'apple_music')
  const deezer = linkUrl(track, 'deezer')
  const meta = presentation?.tracks[track.trackId]

  return {
    id: track.trackId,
    entityId: track.trackId,
    source: meta ? 'stems' : 'preview',
    title: track.title,
    artist: track.artistNames.join(', '),
    prompt: NOTES.get(track.trackId) ?? '',
    x: START_X + column * COLUMN_GAP,
    y: START_Y + row * ROW_GAP,
    rgb: meta?.rgb ?? PALETTE[index % PALETTE.length] ?? PALETTE[0] ?? [96, 96, 104],
    share: meta?.share ?? NO_SHARE,
    links: {
      spotify,
      ...(apple === undefined ? null : { apple }),
      ...(deezer === undefined ? null : { deezer }),
    },
  }
}

const CANONICAL_INTRO = [
  'These are the tracks in the Boneless playlist, in order. Each clip is split into drums, bass, voice and sample from its official preview. Tap a part to take it out. Drag across a waveform to loop that bit.',
  'Tap a cover to listen. Touching a part turns Loop on; open a track in Spotify or Apple Music for the full version.',
]

const CANONICAL_SECTIONS: ReadonlyArray<CanvasSection> = [
  {
    x: 4400,
    width: 800,
    title: 'Gliding over the beat',
    body: [
      'Some of these tracks feel like the voice glides over the beat, or like it sits slightly off it. That is a note about delivery and placement, not a measurement: none of the preview clips has been checked for meter, swing or syncopation.',
      'Treat that as a listening prompt. The beat may be drumless, sparse or steady; what changes is where the voice lands and what you notice holding the time.',
    ],
  },
  {
    x: 5500,
    width: 800,
    title: 'So what makes it boneless?',
    body: [
      "It isn't only missing drums. A kit gives you a hit you can predict, over and over. Take it away and you have to find the time yourself, in a loop, a bassline or somebody's breathing.",
      "Pull the drums out and the steady pulse can fall to the level of the drumless tracks here. The bones were the drums. What you're nodding to now is everything they were holding up.",
      "While curating this, it started to feel like a love letter to Griselda, but lol - I'm gonna try and go a little farther and wider than that. May need a couple of posts to cover all the stuff? idk.",
      [
        {
          text: 'Boneless on Spotify',
          href: 'https://open.spotify.com/playlist/2cV7EcCjRIKPibAMIGFjUj',
        },
      ],
    ],
  },
]

export const canonicalCanvas = (
  base: CanvasDefinition,
  snapshot: CanvasPlaylistSnapshot,
  presentation?: CanvasPresentation,
): CanvasDefinition => ({
  ...base,
  intro: CANONICAL_INTRO,
  sections: CANONICAL_SECTIONS,
  tracks: snapshot.tracks.map((track, index) => trackFromSnapshot(track, index, presentation)),
})
