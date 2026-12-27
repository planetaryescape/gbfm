/* oxlint-disable anti-slop-effect/no-manual-tagged-construction -- Structural expectations intentionally describe the public tagged result. */
import { describe, expect, test } from 'vitest'

import { parseRichContent } from './source'
import {
  activeTracklistIndex,
  formatTracklistTimestamp,
  parseTracklistEntry,
  tracklistDisplayParts,
  trackStreamingLinks,
} from './tracklist'

describe('tracklist timestamps', () => {
  test('preserves exact Boomkat release links from tracklist Markdown', () => {
    const url = 'https://boomkat.com/products/tplay-special-extended-edition'
    const parsed = parseRichContent(`:::tracklist\n- 25:13 [SND - B2 - Tplay](${url})\n:::`)
    expect(parsed.diagnostics).toEqual([])
    const entry = parseTracklistEntry(`25:13 SND - B2 - Tplay ${url}`)
    expect(entry.links).toEqual([url])
    expect(trackStreamingLinks(entry)).toContainEqual({
      label: 'Boomkat',
      href: url,
      exact: true,
    })
    expect(parsed.document.blocks).toEqual([{ _tag: 'Tracklist', tracks: [entry] }])
  })

  test('parses MM:SS, H:MM:SS, bracketed, and dash-separated prefixes with artist/title splits', () => {
    expect(parseTracklistEntry('00:00 Halftribe\tIntro')).toEqual({
      artist: 'Halftribe',
      title: 'Intro',
      timestamp: 0,
    })
    expect(parseTracklistEntry('[04:32] Space Afrika\tkitty')).toEqual({
      artist: 'Space Afrika',
      title: 'kitty',
      timestamp: 272,
    })
    expect(parseTracklistEntry('12:05 - Purelink - Maintain The Bliss')).toEqual({
      artist: 'Purelink',
      title: 'Maintain The Bliss',
      timestamp: 725,
    })
    expect(parseTracklistEntry('1:02:15 Dario Zenker\tThe Tease')).toEqual({
      artist: 'Dario Zenker',
      title: 'The Tease',
      timestamp: 3735,
    })
    expect(parseTracklistEntry('64:00 Closing')).toEqual({
      title: 'Closing',
      timestamp: 3840,
    })
  })

  test('preserves untimestamped titles and numeric artist names without false positives', () => {
    expect(parseTracklistEntry('500\t21 insecurities')).toEqual({
      artist: '500',
      title: '21 insecurities',
    })
    expect(parseTracklistEntry('05. DING DONG DOMBOLO')).toEqual({ title: '05. DING DONG DOMBOLO' })
    expect(parseTracklistEntry('12:51')).toEqual({ title: '12:51' })
    expect(parseTracklistEntry('12:99 Invalid Seconds')).toEqual({
      title: '12:99 Invalid Seconds',
    })
  })

  test('resolves display parts for both split and legacy combined tracklist entries', () => {
    expect(tracklistDisplayParts({ title: 'Halftribe\tIntro' })).toEqual({
      artist: 'Halftribe',
      title: 'Intro',
    })
    expect(tracklistDisplayParts({ artist: 'Purelink', title: 'Kite Scene' })).toEqual({
      artist: 'Purelink',
      title: 'Kite Scene',
    })
    expect(tracklistDisplayParts({ title: 'Plain Entry' })).toEqual({ title: 'Plain Entry' })
  })

  test('parses timestamped :::tracklist directives cleanly', () => {
    const parsed = parseRichContent(
      ':::tracklist\n- 00:00 Halftribe\tIntro\n- 03:45 Purelink\tKite Scene\n- Plain Entry\n:::',
    )

    expect(parsed.diagnostics).toEqual([])
    expect(parsed.document.blocks).toEqual([
      {
        _tag: 'Tracklist',
        tracks: [
          { artist: 'Halftribe', title: 'Intro', timestamp: 0 },
          { artist: 'Purelink', title: 'Kite Scene', timestamp: 225 },
          { title: 'Plain Entry' },
        ],
      },
    ])
  })

  test('formats timestamps consistently', () => {
    expect(formatTracklistTimestamp(0)).toBe('00:00')
    expect(formatTracklistTimestamp(65)).toBe('01:05')
    expect(formatTracklistTimestamp(3661)).toBe('1:01:01')
    expect(formatTracklistTimestamp(-5)).toBe('00:00')
  })

  test('resolves active tracklist index for playback position', () => {
    const tracks = [
      { title: 'One', timestamp: 0 },
      { title: 'Two', timestamp: 120 },
      { title: 'Untimestamped' },
      { title: 'Three', timestamp: 300 },
    ]

    expect(activeTracklistIndex(tracks, 0)).toBe(0)
    expect(activeTracklistIndex(tracks, 119.9)).toBe(0)
    expect(activeTracklistIndex(tracks, 120)).toBe(1)
    expect(activeTracklistIndex(tracks, 299)).toBe(1)
    expect(activeTracklistIndex(tracks, 300)).toBe(3)
    expect(activeTracklistIndex([{ timestamp: 60 }], 10)).toBeNull()
  })
})

describe('tracklist streaming links', () => {
  test('lifts streaming URLs out of a line and leaves the credit intact', () => {
    expect(
      parseTracklistEntry('42:10 [kimetsu.] - taola | https://kimetsu.bandcamp.com/track/taola'),
    ).toEqual({
      artist: '[kimetsu.]',
      title: 'taola',
      timestamp: 2530,
      links: ['https://kimetsu.bandcamp.com/track/taola'],
    })
  })

  test('keeps URLs from unknown hosts as text', () => {
    expect(parseTracklistEntry('Demo https://bandcamp.com.example.net/x')).toEqual({
      title: 'Demo https://bandcamp.com.example.net/x',
    })
  })

  test('prefers an exact link over a search on the same platform', () => {
    const links = trackStreamingLinks({
      title: 'kitty',
      artist: 'Space Afrika',
      links: ['https://open.spotify.com/track/abc'],
    })

    expect(links.filter((link) => link.label === 'Spotify')).toEqual([
      { label: 'Spotify', href: 'https://open.spotify.com/track/abc', exact: true },
    ])
    expect(links.find((link) => link.label === 'Bandcamp')?.href).toBe(
      'https://bandcamp.com/search?item_type=t&q=Space%20Afrika%20kitty',
    )
  })
})
