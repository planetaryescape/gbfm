import { describe, expect, it } from 'vitest'

import {
  glyphs as mobileGlyphs,
  type GlyphName as MobileGlyphName,
} from '../../../mobile/src/icons/glyphs'
import { type GlyphDef, type GlyphName, glyphMarkup, glyphs } from './icons'

/** Exact canonical-to-web names, including the three names that differ by platform. */
const canonicalToWeb = {
  heart: 'heart',
  play: 'play',
  pause: 'pause',
  previous: 'skipBack',
  next: 'skipForward',
  sleeve: 'album',
  disc: 'disc',
  warning: 'warning',
  chevronUp: 'chevronUp',
  chevronDown: 'chevronDown',
  chevronLeft: 'chevronLeft',
  chevronRight: 'chevronRight',
  shuffle: 'shuffle',
  close: 'close',
  check: 'check',
  more: 'more',
  reply: 'reply',
  compose: 'compose',
  arrowUp: 'arrowUp',
  arrowDown: 'arrowDown',
} as const satisfies Readonly<Record<MobileGlyphName, GlyphName>>

const isMobileGlyphName = (name: string): name is MobileGlyphName => name in mobileGlyphs

const canonicalPairs = Object.keys(canonicalToWeb)
  .filter(isMobileGlyphName)
  .map((mobile) => ({ mobile, web: canonicalToWeb[mobile] }))

// Pixel grammar: absolute move/line/horizontal/vertical/close only, on the integer 24×24 grid.
const pixelPath = /^(?:[MLHVZ](?:\s*-?\d+(?:[ ,]-?\d+)?)?\s*)+$/

const coordinates = (path: string) => (path.match(/-?\d+(?:\.\d+)?/g) ?? []).map(Number)

describe('pixel glyphs', () => {
  it('reads the complete canonical mobile glyph set', () => {
    expect(canonicalPairs).toHaveLength(Object.keys(mobileGlyphs).length)
    expect(canonicalPairs.length).toBeGreaterThanOrEqual(19)
  })

  it.each(canonicalPairs)('mirrors canonical mobile glyph $mobile exactly', ({ mobile, web }) => {
    expect(glyphs[web]).toEqual(mobileGlyphs[mobile])
  })

  it.each(Object.entries(glyphs))('%s uses stepped integer paths on the 24×24 grid', (_, def) => {
    const glyph: GlyphDef = def
    const paths = [glyph.fill, glyph.stroke].filter((path) => path !== undefined)
    expect(paths.length).toBeGreaterThan(0)

    for (const path of paths) {
      expect(path).toMatch(pixelPath)

      for (const value of coordinates(path)) {
        expect(Number.isInteger(value)).toBe(true)
        expect(value).toBeGreaterThanOrEqual(0)
        expect(value).toBeLessThanOrEqual(24)
      }
    }
  })

  it('renders fills before square-capped, mitred 2px strokes like Glyph.tsx', () => {
    expect(glyphMarkup('album', 'icon')).toBe(
      '<svg class="icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M11 11H13V13H11Z" fill="currentColor"/><path d="M3 3H21V21H3Z M8 8H16V16H8Z" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter"/></svg>',
    )
  })
})

// Every web view source, read as text so the audit cannot drift from what ships.
const sources = import.meta.glob<string>(
  ['../**/*.ts', '!../**/*.test.ts', '!../**/*.test-support.ts'],
  {
    query: '?raw',
    import: 'default',
    eager: true,
  },
)

/** Intentional exceptions: brand marks stay readable and unmodified; the hill scrubber is a data curve. */
const svgOwners = new Set([
  './icons.ts',
  './music-platform-icon.ts',
  './wordmark.ts',
  '../features/profile/social-icon.ts',
  '../features/connect/brand.ts',
  '../features/player/scrubber.ts',
])

describe('web icon audit', () => {
  const files = Object.entries(sources)

  it('scans the web sources', () => {
    expect(files.length).toBeGreaterThan(100)
    expect(files.map(([path]) => path)).toContain('../features/player/fullscreen.ts')
  })

  it.each(files)('%s has no smooth icon fallback', (path, source) => {
    expect(source).not.toMatch(/\blucide\b|\biconPaths\b|\bpixelIcon\b/)
    expect(source).not.toMatch(/stroke-linecap['"]?\s*[,=:]\s*['"]round/)
    expect(source).not.toMatch(/stroke-linejoin['"]?\s*[,=:]\s*['"]round/)
    // Text glyphs standing in for icon buttons.
    expect(source).not.toMatch(/\.children\('[×✕✖▶⏸]'\)/)

    const ownsSvg = svgOwners.has(path)
    expect(ownsSvg || !/\.el\('svg'\)|<svg[\s>]/.test(source)).toBe(true)
    expect(ownsSvg || !/\.el\('(?:circle|ellipse)'\)|<(?:circle|ellipse)[\s/>]/.test(source)).toBe(
      true,
    )
  })
})
