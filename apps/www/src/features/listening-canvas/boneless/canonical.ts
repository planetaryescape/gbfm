import type {
  CanvasDefinition,
  CanvasPlaylistSnapshot,
  CanvasPlaylistSnapshotTrack,
  CanvasPresentation,
  CanvasSection,
  CanvasTrack,
} from '../contracts'
import { arrangeLandscape } from './landscape'

const NO_SHARE = { drums: 0, bass: 0, vocals: 0, other: 0 }

const NOTES = new Map<string, string>([
  ['75c2aa7d-2d29-450e-8fd5-d441498c6147', 'this curation would be incomplete without EAST 💀'],
])

const LISTENING_NOTES = new Map<string, string>([
  [
    'dip dip diver',
    'The sample and bass hold this track together. The voice sits on top of those anchors. The drums sit low in the mix, do not anchor the track, and it still sounds just as good without them.',
  ],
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

const titleKey = (title: string) =>
  title
    .toLowerCase()
    .replace(/\s*[([]\s*(?:feat|ft|with)\b.*$/, '')
    .trim()

const editorialPrompt = (
  track: CanvasPlaylistSnapshotTrack,
  editorial: ReadonlyArray<CanvasTrack>,
) => {
  const title = titleKey(track.title)
  const artists = new Set(track.artistNames.map((name) => name.toLowerCase()))

  return editorial.find(
    (candidate) =>
      titleKey(candidate.title) === title &&
      candidate.artist.split(', ').some((name) => artists.has(name.toLowerCase())),
  )?.prompt
}

const trackFromSnapshot = (
  track: CanvasPlaylistSnapshotTrack,
  index: number,
  presentation: CanvasPresentation | undefined,
  editorial: ReadonlyArray<CanvasTrack>,
): CanvasTrack => {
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
    prompt:
      NOTES.get(track.trackId) ??
      LISTENING_NOTES.get(track.title.toLowerCase()) ??
      editorialPrompt(track, editorial) ??
      '',
    x: 0,
    y: 0,
    rgb: meta?.rgb ?? PALETTE[index % PALETTE.length] ?? PALETTE[0] ?? [96, 96, 104],
    share: meta?.share ?? NO_SHARE,
    rhythm: meta?.rhythm,
    loop: meta?.loop,
    links: {
      spotify,
      ...(apple === undefined ? null : { apple }),
      ...(deezer === undefined ? null : { deezer }),
    },
  }
}

const CANONICAL_INTRO = [
  'Boneless includes drumless tracks, sparse drums and loose vocal delivery. Those qualities can overlap.',
  'Tap any cover to play. Drag the map or use the area buttons to move around. Mute or solo a part; drag across its waveform to loop a section. Next and Previous keep the playlist order.',
]

const CANONICAL_SECTIONS: ReadonlyArray<CanvasSection> = [
  {
    x: 0,
    y: 1550,
    width: 850,
    title: 'Notes',
    body: [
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
): CanvasDefinition => {
  const landscape = arrangeLandscape(
    snapshot.tracks.map((track, index) =>
      trackFromSnapshot(track, index, presentation, base.tracks),
    ),
  )

  return {
    ...base,
    intro: CANONICAL_INTRO,
    sections: [...landscape.sections, ...CANONICAL_SECTIONS],
    tracks: landscape.tracks,
  }
}
