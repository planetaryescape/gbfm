import type {
  CanvasDefinition,
  CanvasPlaylistSnapshot,
  CanvasPlaylistSnapshotTrack,
  CanvasSection,
  CanvasTrack,
} from '../contracts'

const COLUMNS = 5

const START_X = 1250

const START_Y = 560

const COLUMN_GAP = 440

const ROW_GAP = 400

const NO_SHARE = { drums: 0, bass: 0, vocals: 0, other: 0 }

const NOTES = new Map<string, string>([
  [
    'daff1491-eab6-464f-9e5f-79f55d47e298',
    'boneless and gliding over the beat. its like drumless boom bap',
  ],
  ['8006370d-692a-48c2-9473-23a18bcea8be', 'boneless in the sense of odd time signature'],
  [
    '5be4fa79-ce6f-48c5-bf3f-f2fe209c9c83',
    'this was a bit controversial when it came out because of how off beat earl was, love this track sm. lets focus our preview on earl',
  ],
  ['1d765e8e-d2c1-4f54-a25f-4ca8ad61e26e', 'more on the boom bap side of spectrum'],
  [
    '0f1bd200-24f7-4fde-8de6-66c454b987cf',
    'niontay and the crew all gliding like offbeat on this. fire, such a high energy track for me',
  ],
  ['75c2aa7d-2d29-450e-8fd5-d441498c6147', 'this curation would be incomplete without EAST 💀'],
  [
    '8c59363b-bf2c-4a15-954f-8cb42a98eb57',
    'vocals overlapping and not sitting directly on the time signature',
  ],
  ['c9595d03-7fce-40c8-802c-715cbf2902cd', 'good example of drumless, and slightly offbeat too'],
  ['91a7ea27-6f9d-4822-8f9c-5ca19cacffbf', 'drumless boom bap example'],
])

const COLORS = new Map<string, readonly [number, number, number]>([
  ['511cc5b2-367d-470c-80a0-839aba19446c', [154, 128, 109]],
  ['785e207e-57d9-49d0-a0e5-ae1f83049c55', [84, 92, 119]],
  ['fc3b40d7-343c-42fb-8307-be5149897d46', [130, 115, 86]],
  ['ebaebd59-8477-4cf8-80f4-1ce37e053c22', [160, 160, 160]],
  ['6d56c467-0dbf-452a-92b6-3cedb27b6e4d', [102, 48, 44]],
  ['d3b55864-bdc6-4de4-b349-885dea6888f8', [130, 115, 86]],
  ['daff1491-eab6-464f-9e5f-79f55d47e298', [84, 92, 119]],
  ['8006370d-692a-48c2-9473-23a18bcea8be', [61, 59, 60]],
  ['5be4fa79-ce6f-48c5-bf3f-f2fe209c9c83', [150, 134, 120]],
  ['1d765e8e-d2c1-4f54-a25f-4ca8ad61e26e', [234, 238, 228]],
  ['0f1bd200-24f7-4fde-8de6-66c454b987cf', [124, 116, 62]],
  ['75c2aa7d-2d29-450e-8fd5-d441498c6147', [61, 59, 60]],
  ['8c59363b-bf2c-4a15-954f-8cb42a98eb57', [70, 119, 165]],
  ['c9595d03-7fce-40c8-802c-715cbf2902cd', [66, 68, 72]],
  ['91a7ea27-6f9d-4822-8f9c-5ca19cacffbf', [45, 41, 38]],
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

const trackFromSnapshot = (track: CanvasPlaylistSnapshotTrack, index: number): CanvasTrack => {
  const column = index % COLUMNS
  const row = Math.floor(index / COLUMNS)
  const spotify = linkUrl(track, 'spotify') ?? ''
  const apple = linkUrl(track, 'apple_music')
  const deezer = linkUrl(track, 'deezer')

  return {
    id: track.trackId,
    entityId: track.trackId,
    source: 'preview',
    title: track.title,
    artist: track.artistNames.join(', '),
    prompt: NOTES.get(track.trackId) ?? '',
    x: START_X + column * COLUMN_GAP,
    y: START_Y + row * ROW_GAP,
    rgb: COLORS.get(track.trackId) ??
      PALETTE[index % PALETTE.length] ??
      PALETTE[0] ?? [96, 96, 104],
    share: NO_SHARE,
    links: {
      spotify,
      ...(apple === undefined ? null : { apple }),
      ...(deezer === undefined ? null : { deezer }),
    },
  }
}

const CANONICAL_INTRO = [
  'These are the tracks in the Boneless playlist, in order. Each one plays an official preview clip as a single mix. Full stems are not split out here yet, so the part faders stay away; open a track in Spotify or Apple Music for the full version.',
  'Tap a cover to listen. Drag across the waveform to loop a part, or use the transport controls below.',
]

const CANONICAL_SECTIONS: ReadonlyArray<CanvasSection> = [
  {
    x: 3650,
    width: 800,
    title: 'Gliding over the beat',
    body: [
      'Some of these tracks feel like the voice glides over the beat, or like it sits slightly off it. That is a note about delivery and placement, not a measurement: none of the preview clips has been checked for meter, swing or syncopation.',
      'Nobles and Signal sit in the drumless boom bap bag. 74 raises the odd time signature question. Words2LiveBy and Real hiphop are about Earl and the crew riding the pulse. LochNess and tailwind lean on overlapping or slightly offbeat voices. Those are listening notes, not verdicts.',
    ],
  },
  {
    x: 4750,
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
): CanvasDefinition => ({
  ...base,
  intro: CANONICAL_INTRO,
  sections: CANONICAL_SECTIONS,
  tracks: snapshot.tracks.map(trackFromSnapshot),
})
