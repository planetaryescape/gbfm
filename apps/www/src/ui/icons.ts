import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'

// ---------------------------------------------------------------------------
// Pixel glyph definitions – canonical 24×24, square caps, miter joins,
// stepped paths. Fill-based icons use `fill`, stroke-based use `stroke`,
// and compound icons use both. Matches apps/mobile/src/icons/glyphs.ts.
// ---------------------------------------------------------------------------

export type GlyphDef = { readonly fill?: string; readonly stroke?: string }

export const glyphs = {
  calendar: { stroke: 'M3 5H21V21H3ZM3 10H21M8 3V7M16 3V7M8 15H10M14 15H16' },
  // ---- canonical mobile glyphs (identical paths) ----
  heart: { stroke: 'M3 5H9V8H15V5H21V14H18V17H15V20H9V17H6V14H3Z' },
  play: { fill: 'M6 4V20H10V17H14V14H18V10H14V7H10V4Z' },
  pause: { fill: 'M6 4H10V20H6Z M14 4H18V20H14Z' },
  skipBack: { fill: 'M4 4H7V20H4Z M20 4V20H17V17H14V14H10V10H14V7H17V4Z' },
  expand: { stroke: 'M14 5H19V10 M19 5L13 11 M10 19H5V14 M5 19L11 13' },
  collapse: { stroke: 'M18 11H13V6 M19 5L13 11 M6 13H11V18 M5 19L11 13' },
  seekBack: {
    fill: 'M22 4V20H19V17H16V14H12V10H16V7H19V4Z M12 4V20H9V17H6V14H2V10H6V7H9V4Z',
  },
  seekForward: {
    fill: 'M2 4V20H5V17H8V14H12V10H8V7H5V4Z M12 4V20H15V17H18V14H22V10H18V7H15V4Z',
  },
  skipForward: { fill: 'M17 4H20V20H17Z M4 4V20H7V17H10V14H14V10H10V7H7V4Z' },
  album: { stroke: 'M3 3H21V21H3Z M8 8H16V16H8Z', fill: 'M11 11H13V13H11Z' },
  chevronUp: { stroke: 'M6 15L12 9L18 15' },
  chevronDown: { stroke: 'M6 9L12 15L18 9' },
  chevronLeft: { stroke: 'M15 6L9 12L15 18' },
  chevronRight: { stroke: 'M9 6L15 12L9 18' },
  shuffle: {
    stroke: 'M3 6H6L18 18H21 M17 14L21 18L17 22 M3 18H6L10 14 M14 10L18 6H21 M17 2L21 6L17 10',
  },
  close: { stroke: 'M6 6L18 18 M18 6L6 18' },
  check: { stroke: 'M4 12L9 17L20 6' },
  more: { fill: 'M4 10H8V14H4Z M10 10H14V14H10Z M16 10H20V14H16Z' },
  reply: { stroke: 'M3 4H21V16H11L6 20V16H3Z' },
  compose: { stroke: 'M12 4V20 M4 12H20' },
  arrowUp: { stroke: 'M12 20V5 M6 11L12 5L18 11' },
  arrowRight: { fill: 'M3 10H13V5H15V7H17V9H19V11H21V13H19V15H17V17H15V19H13V14H3Z' },
  arrowDown: { stroke: 'M12 4V19 M6 13L12 19L18 13' },
  warning: { stroke: 'M12 3L22 20H2Z M12 9V13', fill: 'M11 15H13V17H11Z' },

  // ---- web-extended pixel glyphs ----
  mediaPlay: { fill: 'M7 4H10V6H13V8H16V10H19V14H16V16H13V18H10V20H7Z' },
  mediaPause: {
    fill: 'M7 4H10V12H8V14H10V20H7V18H5V6H7Z M14 4H17V6H19V8H17V10H19V18H17V20H14Z',
  },
  home: { stroke: 'M3 12H6V9H9V6H15V9H18V12H21 M5 12V21H19V12 M10 21V16H14V21' },
  link: { stroke: 'M9 7H7V9H5V15H7V17H9 M15 7H17V9H19V15H17V17H15 M8 12H16' },
  edit: {
    stroke: 'M15 3H19V7H17V9H15V11H13V13H11V15H9V17H7V19H5V15H7V13H9V11H11V9H13V7H15V3Z M12 20H20',
  },
  externalLink: { stroke: 'M14 3H21V10 M21 3L10 14 M18 14V20H4V6H10' },
  music: {
    stroke: 'M8 4V17 M20 2V15 M8 4H20',
    fill: 'M5 15H8V18H5V15Z M17 13H20V16H17V13Z',
  },
  sparkles: {
    fill: 'M11 2H13V7H15V9H17V11H22V13H17V15H15V17H13V22H11V17H9V15H7V13H2V11H7V9H9V7H11V2Z',
  },
  listPlus: { stroke: 'M3 6H16 M3 12H11 M3 18H16 M18 9V15 M15 12H21' },
  search: {
    stroke: 'M9 3H15V5H17V7H19V15H17V17H15V19H9V17H7V15H5V7H7V5H9V3Z M17 17L21 21',
  },
  disc: {
    stroke:
      'M8 2H16V4H18V6H20V16H18V18H16V20H8V18H6V16H4V6H6V4H8V2Z M9 8H15V10H17V14H15V16H9V14H7V10H9V8Z',
    fill: 'M11 11H13V13H11Z',
  },
  editorial: { stroke: 'M5 3H19V21H5V3Z M9 7H15V9H9V7Z M9 13H15 M9 17H13' },
  menu: { stroke: 'M4 6H20 M4 12H20 M4 18H20' },
  tabs: { stroke: 'M3 6H21V18H3V6Z M9 6V18 M15 6V18' },
  info: {
    stroke: 'M8 2H16V4H18V6H20V8H22V16H20V18H18V20H16V22H8V20H6V18H4V16H2V8H4V6H6V4H8V2Z',
    fill: 'M11 7H13V9H11V7Z M11 11H13V17H11V11Z',
  },
  list: {
    fill: 'M3 5H5V7H3V5Z M3 11H5V13H3V11Z M3 17H5V19H3V17Z',
    stroke: 'M8 6H21 M8 12H21 M8 18H21',
  },
  queue: {
    fill: 'M15 11H17V13H19V15H21V17H19V19H17V21H15V11Z',
    stroke: 'M4 6H20 M4 12H11 M4 18H11',
  },
  volumeOff: { fill: 'M2 8H6L11 4V20L6 16H2V8Z', stroke: 'M16 9L22 15 M22 9L16 15' },
  volume: { fill: 'M2 8H6L11 4V20L6 16H2V8Z', stroke: 'M16 9V15 M19 7V17' },
  radio: {
    stroke: 'M3 9H21V21H3V9Z M7 9L16 4',
    fill: 'M7 13H11V17H7V13Z M14 13H18V14H14V13Z M14 16H18V17H14V16Z',
  },
  mail: { stroke: 'M3 5H21V19H3V5Z M3 5L12 13L21 5' },
  upload: { stroke: 'M3 15V20H21V15 M12 3V14 M7 8L12 3L17 8' },
  rss: {
    stroke: 'M4 11V20 M4 4H6V6H8V8H10V10H12V12H14V14H16V16H18V18H20V20',
    fill: 'M4 18H7V21H4V18Z',
  },
  dashboard: { fill: 'M3 3H10V12H3V3Z M14 3H21V8H14V3Z M14 12H21V21H14V12Z M3 16H10V21H3V16Z' },
  logIn: { stroke: 'M15 3H20V21H15 M3 12H15 M11 8L15 12L11 16' },
  logOut: { stroke: 'M9 3H4V21H9 M9 12H21 M17 8L21 12L17 16' },
  message: { stroke: 'M3 4H21V16H11L6 20V16H3Z' },
  replies: {
    stroke: 'M3 4H21V16H11L6 20V16H3Z',
    fill: 'M8 9H10V11H8V9Z M14 9H16V11H14V9Z',
  },
  eye: {
    stroke: 'M2 12H4V10H6V8H9V6H15V8H18V10H20V12H22 M2 12H4V14H6V16H9V18H15V16H18V14H20V12',
    fill: 'M10 10H14V14H10Z',
  },
  refresh: { stroke: 'M20 12V17H18V19H16V21H8V19H6V17H4V7H6V5H8V3H16V5H18V7 M14 7H18V3' },
  lock: { stroke: 'M4 11H20V21H4Z M8 11V5H10V3H14V5H16V11', fill: 'M11 14H13V18H11Z' },
  monitor: { stroke: 'M2 4H22V17H2Z M8 21H16 M12 17V21' },
  globe: {
    stroke:
      'M8 2H16V4H18V6H20V8H22V16H20V18H18V20H16V22H8V20H6V18H4V16H2V8H4V6H6V4H8V2Z M2 12H22 M12 2V22',
  },
  user: { stroke: 'M9 3H15V5H16V10H15V12H9V10H8V5H9Z M4 21V18H6V16H18V18H20V21' },
} as const satisfies Record<string, GlyphDef>

export type GlyphName = keyof typeof glyphs

// ---------------------------------------------------------------------------
// SVG renderer – matches apps/mobile/src/icons/Glyph.tsx rendering contract
// ---------------------------------------------------------------------------

export const glyph = <Message>(
  h: Html.H<Message>,
  name: GlyphName,
  className: string,
): View.Content<Message> => {
  const def: GlyphDef = glyphs[name]
  const children: Array<View.Content<Message>> = []

  if (def.fill) children.push(h.el('path').attr('d', def.fill).attr('fill', 'currentColor'))

  if (def.stroke) {
    children.push(
      h
        .el('path')
        .attr('d', def.stroke)
        .attr('fill', 'none')
        .attr('stroke', 'currentColor')
        .attr('stroke-width', '2')
        .attr('stroke-linecap', 'square')
        .attr('stroke-linejoin', 'miter'),
    )
  }

  return h
    .el('svg')
    .attr('class', className)
    .attr('viewBox', '0 0 24 24')
    .attr('aria-hidden', String(true))
    .children(children)
}

const escapeAttribute = (value: string) => value.replaceAll('&', '&amp;').replaceAll('"', '&quot;')

/** The same glyph contract as static markup, for server-rendered HTML-string pages. */
export const glyphMarkup = (name: GlyphName, className: string): string => {
  const def: GlyphDef = glyphs[name]
  const fill = def.fill ? `<path d="${def.fill}" fill="currentColor"/>` : ''

  const stroke = def.stroke
    ? `<path d="${def.stroke}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="square" stroke-linejoin="miter"/>`
    : ''

  return `<svg class="${escapeAttribute(className)}" viewBox="0 0 24 24" aria-hidden="true">${fill}${stroke}</svg>`
}

// ---------------------------------------------------------------------------
// Brand mark icons – intentional exceptions, kept unmodified
// ---------------------------------------------------------------------------

const spotifyPath =
  'M12 0C5.4 0 0 5.4 0 12s5.4 12 12 12 12-5.4 12-12S18.66 0 12 0zm5.521 17.34c-.24.359-.66.48-1.021.24-2.82-1.74-6.36-2.101-10.561-1.141-.418.122-.779-.179-.899-.539-.12-.421.18-.78.54-.9 4.56-1.021 8.52-.6 11.64 1.32.42.18.479.659.301 1.02zm1.44-3.3c-.301.42-.841.6-1.262.3-3.239-1.98-8.159-2.58-11.939-1.38-.479.12-1.02-.12-1.14-.6-.12-.48.12-1.021.6-1.141C9.6 9.9 15 10.561 18.72 12.84c.361.181.54.78.241 1.2zm.12-3.36C15.24 8.4 8.82 8.16 5.16 9.301c-.6.179-1.2-.181-1.38-.721-.18-.601.18-1.2.72-1.381 4.26-1.26 11.28-1.02 15.721 1.621.539.3.719 1.02.419 1.56-.299.421-1.02.599-1.559.3z'

export const spotifyIcon = <Message>(
  h: Html.H<Message>,
  className: string,
): View.Content<Message> =>
  h
    .el('svg')
    .attr('class', className)
    .attr('viewBox', '0 0 24 24')
    .attr('fill', '#1DB954')
    .attr('aria-hidden', String(true))
    .children([h.el('path').attr('d', spotifyPath)])

// YouTube brand silhouette – used for YouTube links; inherits the surrounding text colour
export const youtubeBrandPath =
  'M23.498 6.186a3.016 3.016 0 0 0-2.122-2.136C19.505 3.545 12 3.545 12 3.545s-7.505 0-9.377.505A3.017 3.017 0 0 0 .502 6.186C0 8.07 0 12 0 12s0 3.93.502 5.814a3.016 3.016 0 0 0 2.122 2.136c1.871.505 9.376.505 9.376.505s7.505 0 9.377-.505a3.015 3.015 0 0 0 2.122-2.136C24 15.93 24 12 24 12s0-3.93-.502-5.814zM9.545 15.568V8.432L15.818 12l-6.273 3.568z'

export const youtubeBrandIcon = <Message>(
  h: Html.H<Message>,
  className: string,
): View.Content<Message> =>
  h
    .el('svg')
    .attr('class', className)
    .attr('viewBox', '0 0 24 24')
    .attr('fill', 'currentColor')
    .attr('aria-hidden', String(true))
    .children([h.el('path').attr('d', youtubeBrandPath)])
