import type { ArticleCopy } from '../article-copy'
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

const CROWN_ROYAL_BAG = '4dfaa172-23b8-427b-b2aa-9ac00c2fea31'

const STORMZYFREE = '1fb18bb3-96b0-42d8-832b-95799a392b55'

const LONELIEST_MAN = 'e3a8f13c-0b5d-4c40-979f-9e894387475d'

const CONTRAST =
  "I know the tracks on this side of the energy scale aren't boneless tracks. I'm just adding them as a palette cleanser, for contrast, so you can see what the other side looks like."

const NOTES = new Map<string, string>([
  ['75c2aa7d-2d29-450e-8fd5-d441498c6147', 'this curation would be incomplete without EAST 💀'],
  [STORMZYFREE, CONTRAST],
  [LONELIEST_MAN, 'The shared sample.'],
])

const SAMPLE_FAMILY = [CROWN_ROYAL_BAG, STORMZYFREE, LONELIEST_MAN]

const relatedTo = (id: string, article: ArticleCopy | undefined) => {
  const family = SAMPLE_FAMILY.includes(id) ? SAMPLE_FAMILY : []

  return [...new Set([...(article?.related.get(id) ?? []), ...family])].filter(
    (other) => other !== id,
  )
}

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
  article: ArticleCopy | undefined,
): CanvasTrack => {
  const spotify = linkUrl(track, 'spotify') ?? ''
  const apple = linkUrl(track, 'apple_music')
  const deezer = linkUrl(track, 'deezer')
  const meta = presentation?.tracks[track.trackId]
  const note = NOTES.get(track.trackId)

  return {
    id: track.trackId,
    entityId: track.trackId,
    source: meta ? 'stems' : 'preview',
    title: track.title,
    artist: track.artistNames.join(', '),
    notes: [...(article?.notes.get(track.trackId) ?? []), ...(note ? [note] : [])],
    related: relatedTo(track.trackId, article),
    annotated: note !== undefined || (article?.annotated.has(track.trackId) ?? false),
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

const CANONICAL_SECTIONS: ReadonlyArray<CanvasSection> = [
  {
    x: 0,
    y: 1550,
    width: 850,
    title: 'Notes',
    body: [
      "Another element of boneless raps that we've enjoyed over the years is when the raps aren't following a conventional time signature and are sitting slightly off beat, like Earl Sweatshirt, MIKE, Niontay and El Cousteau. Gliding over the beat. This element of boneless is a big part of what me and the boys enjoy.",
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
  article?: ArticleCopy,
): CanvasDefinition => {
  const landscape = arrangeLandscape(
    snapshot.tracks.map((track, index) => trackFromSnapshot(track, index, presentation, article)),
  )

  return {
    ...base,
    intro: article?.intro ?? [],
    contrast: CONTRAST,
    sections: [...landscape.sections, ...CANONICAL_SECTIONS],
    tracks: landscape.tracks,
  }
}
