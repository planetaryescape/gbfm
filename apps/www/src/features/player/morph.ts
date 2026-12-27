import { Mount } from '@effect/ui'
import { Effect, Stream } from 'effect'

const MORPH = 'data-morph'

const PAGE_MORPH = 'data-player-morph'

const OPEN_DURATION = 680

const CLOSE_DURATION = 520

const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

type Fit = 'box' | 'icon' | 'toggle' | 'width' | 'text' | 'line' | 'title' | 'start' | 'end'

const PLAY = ':is([aria-label="Play"], [aria-label="Pause"])'

const SHARED: ReadonlyArray<readonly [source: string, target: string, fit: Fit]> = [
  ['.mix-progress [aria-label="Open full player"]', '.player-collapse', 'box'],
  ['.mix-progress [aria-label="Open full player"] svg', '.player-collapse svg', 'icon'],
  ['.mix-progress [aria-label="Open full player"] path', '.player-collapse path', 'toggle'],
  ['header .artwork', '.player-artwork', 'box'],
  ['header h1', '.player-title', 'title'],
  [`header ${PLAY}`, `.player-transport ${PLAY}`, 'box'],
  [`header ${PLAY} svg`, `.player-transport ${PLAY} svg`, 'icon'],
  ['.mix-progress .player-scrubber-desktop', '.player-deck .player-scrubber-desktop', 'width'],
  ['.mix-progress .player-touch-scrubber', '.player-deck .player-touch-scrubber', 'width'],
  ['.mix-progress-readout > :first-child', '.player-readout-elapsed', 'start'],
  ['.mix-progress-readout > :last-child', '.player-readout-remaining', 'end'],
  ['.mix-progress-title', '.player-readout-title', 'line'],
  ['.mix-progress-artist', '.player-readout-artist', 'line'],
]

const CHROME =
  '.player-creators, .player-details > :not(:first-child), .player-transport button:not([aria-label="Play"], [aria-label="Pause"]), .player-footer, .player-tracklist-header'

const visibleBox = (root: ParentNode, selector: string) => {
  for (const element of root.querySelectorAll(selector)) {
    const box = element.getBoundingClientRect()

    if (box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight)
      return { element, box }
  }

  return null
}

type Box = { readonly element: Element; readonly box: DOMRect }

const HOME = { translate: '0px', scale: '1' }

const buttonWidth = (element: Element) =>
  element.closest('button')?.getBoundingClientRect().width ?? 1

const textBox = ({ element, box }: Box) => {
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(element)
  const text = range.getBoundingClientRect()
  const clip = element.parentElement?.getBoundingClientRect().right ?? text.right
  const width = Math.max(0, Math.min(text.width, box.width, clip - text.x))

  return new DOMRect(text.x, text.y, width, text.height)
}

const unionRects = (rects: ReadonlyArray<DOMRect>): DOMRect => {
  let left = Number.POSITIVE_INFINITY
  let top = Number.POSITIVE_INFINITY
  let right = Number.NEGATIVE_INFINITY
  let bottom = Number.NEGATIVE_INFINITY

  for (const rect of rects) {
    left = Math.min(left, rect.left)
    top = Math.min(top, rect.top)
    right = Math.max(right, rect.right)
    bottom = Math.max(bottom, rect.bottom)
  }

  return new DOMRect(left, top, right - left, bottom - top)
}

const textLines = (element: Element): ReadonlyArray<DOMRect> => {
  const range = element.ownerDocument.createRange()
  range.selectNodeContents(element)
  const lines: Array<DOMRect> = []

  for (const rect of Array.from(range.getClientRects())) {
    if (rect.width <= 0 || rect.height <= 0) continue

    const index = lines.findIndex(
      (line) => Math.abs(line.top - rect.top) < Math.max(line.height, rect.height) * 0.4,
    )

    const existing = index === -1 ? undefined : lines[index]

    if (existing) lines[index] = unionRects([existing, rect])
    else lines.push(rect)
  }

  return lines.sort((a, b) => a.top - b.top || a.left - b.left)
}

const typography = (element: Element, scale: number) => {
  const style = getComputedStyle(element)

  return {
    color: style.color,
    fontWeight: style.fontWeight,
    letterSpacing: `${(Number.parseFloat(style.letterSpacing) || 0) / scale}px`,
  }
}

const TEXT_EDGE: Partial<Record<Fit, number>> = { end: 1 }

const textFrames = (source: Box, target: Box, fit: Fit): readonly [Keyframe, Keyframe] => {
  const fontSize = (element: Element) => Number.parseFloat(getComputedStyle(element).fontSize)
  const scale = fontSize(source.element) / fontSize(target.element)
  const from = textBox(source)
  const to = textBox(target)
  const centreX = target.box.left + target.box.width / 2
  const centreY = target.box.top + target.box.height / 2
  const edge = TEXT_EDGE[fit] ?? 0
  const dy = from.top + from.height / 2 - (centreY + scale * (to.top + to.height / 2 - centreY))
  const home: Keyframe = { ...HOME, ...typography(target.element, 1) }

  const away = (dx: number): Keyframe => ({
    translate: `${dx}px ${dy}px`,
    scale: String(scale),
    ...typography(source.element, scale),
  })

  if (fit !== 'line') {
    const restingX = to.left + to.width * edge

    return [away(from.left + from.width * edge - (centreX + scale * (restingX - centreX))), home]
  }

  const width = from.width / scale + 1
  const dx = from.left + (width * scale) / 2 - (target.box.left + width / 2)

  return [
    { ...away(dx), width: `${width}px`, maxWidth: 'none', opacity: from.width > 0 ? 1 : 0 },
    { ...home, width: `${target.box.width}px`, maxWidth: 'none', opacity: 1 },
  ]
}

const wrappedTitle = (source: Box, target: Box) => {
  if (textLines(source.element).length > 1) return true
  const line = textLines(target.element)[0]

  return line !== undefined && line.width > target.box.width + 1
}

const titleFrames = (source: Box, target: Box): readonly [Keyframe, Keyframe] => {
  const fontSize = (element: Element) => Number.parseFloat(getComputedStyle(element).fontSize)
  const scale = fontSize(source.element) / fontSize(target.element)
  const firstLine = textLines(source.element)[0] ?? textBox(source)
  const to = textBox(target)
  const width = source.box.width / scale
  const originX = target.box.left + width / 2
  const originY = target.box.top + target.box.height / 2
  const dx = firstLine.left - (originX + scale * (to.left - originX))

  const dy =
    firstLine.top + firstLine.height / 2 - (originY + scale * (to.top + to.height / 2 - originY))

  const home: Keyframe = {
    ...HOME,
    width: `${target.box.width}px`,
    maxWidth: 'none',
    ...typography(target.element, 1),
  }

  const away: Keyframe = {
    translate: `${dx}px ${dy}px`,
    scale: String(scale),
    width: `${width}px`,
    maxWidth: 'none',
    ...typography(source.element, scale),
  }

  return [away, home]
}

const TITLE_FADE = {
  compact: [
    { opacity: 1, offset: 0 },
    { opacity: 1, offset: 0.4 },
    { opacity: 0, offset: 0.72 },
    { opacity: 0, offset: 1 },
  ],
  ghost: [
    { opacity: 0, offset: 0 },
    { opacity: 0, offset: 0.48 },
    { opacity: 1, offset: 0.82 },
    { opacity: 1, offset: 1 },
  ],
} as const

const titleOpacity = (
  role: 'compact' | 'ghost',
  direction: 'open' | 'close',
): ReadonlyArray<Keyframe> => {
  const frames = TITLE_FADE[role]

  if (direction === 'close') return frames

  return [...frames].reverse().map((frame) => ({ ...frame, offset: 1 - frame.offset }))
}

const titleGhost = (dialog: HTMLElement, source: Box) => {
  const clone = source.element.cloneNode(true)

  if (!(clone instanceof HTMLElement)) return null

  const style = getComputedStyle(source.element)
  clone.removeAttribute('id')
  clone.setAttribute('aria-hidden', 'true')
  Object.assign(clone.style, {
    position: 'fixed',
    left: `${source.box.left}px`,
    top: `${source.box.top}px`,
    width: `${source.box.width}px`,
    height: 'auto',
    maxWidth: 'none',
    margin: '0',
    padding: '0',
    border: '0',
    boxSizing: 'border-box',
    overflow: 'visible',
    color: style.color,
    fontFamily: style.fontFamily,
    fontSize: style.fontSize,
    fontStyle: style.fontStyle,
    fontVariant: style.fontVariant,
    fontWeight: style.fontWeight,
    lineHeight: style.lineHeight,
    letterSpacing: style.letterSpacing,
    wordSpacing: style.wordSpacing,
    textAlign: style.textAlign,
    textIndent: style.textIndent,
    textTransform: style.textTransform,
    textRendering: style.textRendering,
    whiteSpace: style.whiteSpace,
    overflowWrap: style.overflowWrap,
    wordBreak: style.wordBreak,
    hyphens: style.hyphens,
    fontFeatureSettings: style.fontFeatureSettings,
    fontKerning: style.fontKerning,
    fontOpticalSizing: style.fontOpticalSizing,
    fontVariationSettings: style.fontVariationSettings,
    pointerEvents: 'none',
    userSelect: 'none',
    zIndex: '2147483647',
    transition: 'none',
    animation: 'none',
    transform: 'none',
    opacity: '0',
    visibility: 'visible',
  })
  dialog.append(clone)

  return clone
}

const surfaceOf = (element: Element, scale: number) => {
  const style = getComputedStyle(element)

  return {
    color: style.color,
    backgroundColor: style.backgroundColor,
    borderRadius: `${Number.parseFloat(style.borderTopLeftRadius) / scale}px`,
    boxShadow: style.boxShadow.replace(
      /(-?[\d.]+)px/g,
      (_, length) => `${Number(length) / scale}px`,
    ),
  }
}

const framesBetween = (source: Box, target: Box, fit: Fit): readonly [Keyframe, Keyframe] => {
  const from = source.box
  const to = target.box
  const dx = from.left + from.width / 2 - (to.left + to.width / 2)
  const dy = from.top + from.height / 2 - (to.top + to.height / 2)

  if (fit === 'toggle')
    return [
      {
        d: `path("${source.element.getAttribute('d')}")`,
        rotate: '0deg',
        transformOrigin: '12px 12px',
      },
      {
        d: `path("${target.element.getAttribute('d')}")`,
        rotate: '180deg',
        transformOrigin: '12px 12px',
      },
    ]

  if (fit === 'icon') {
    const button = buttonWidth(source.element) / buttonWidth(target.element)

    return [{ scale: String(from.width / to.width / button) }, { scale: '1' }]
  }

  if (fit === 'width') {
    return [
      {
        translate: `${from.left - to.left}px ${dy}px`,
        width: `${from.width}px`,
      },
      { translate: '0px', width: `${to.width}px` },
    ]
  }

  if (fit === 'title') return textFrames(source, target, 'text')

  if (fit !== 'box') return textFrames(source, target, fit)

  const scale = from.width / to.width

  return [
    {
      translate: `${dx}px ${dy}px`,
      scale: `${scale} ${from.height / to.height}`,
      ...surfaceOf(source.element, scale),
    },
    { ...HOME, ...surfaceOf(target.element, 1) },
  ]
}

export const morphPanel = (panel: HTMLElement, dialog: HTMLElement) => {
  const root = panel.ownerDocument.documentElement
  let running: Array<Animation> = []
  let ghost: HTMLElement | null = null

  const reset = () => {
    for (const animation of running) animation.cancel()
    running = []
    ghost?.remove()
    ghost = null
    panel.removeAttribute(MORPH)
    root.removeAttribute(PAGE_MORPH)
  }

  const play = (direction: 'open' | 'close') => {
    reset()

    const page = document.querySelector('.mix-detail:has(.mix-progress button:enabled)')
    const dragged = Number.parseFloat(panel.style.getPropertyValue('--player-drag-y')) > 0

    if (!page || dragged || window.matchMedia('(prefers-reduced-motion: reduce)').matches) return

    panel.setAttribute(MORPH, '')

    const shared = SHARED.flatMap(([from, to, fit]) => {
      const source = visibleBox(page, from)
      const target = visibleBox(panel, to)

      return source && target ? [{ source, target, fit }] : []
    })

    if (!shared.some(({ target }) => target.element.matches('.player-artwork'))) return reset()

    const wrapped = shared.flatMap(({ source, target, fit }) =>
      fit === 'title' && wrappedTitle(source, target) ? [{ source, target }] : [],
    )

    const timing: KeyframeAnimationOptions = {
      duration: direction === 'open' ? OPEN_DURATION : CLOSE_DURATION,
      easing: EASING,
      fill: direction === 'open' ? 'backwards' : 'forwards',
    }

    const fadeTiming: KeyframeAnimationOptions = { ...timing, easing: 'linear' }

    const animateFrames = (
      element: Element,
      frames: ReadonlyArray<Keyframe>,
      options: KeyframeAnimationOptions = timing,
    ) => {
      const animation = element.animate([...frames], options)
      running.push(animation)

      return animation
    }

    const animate = (element: Element, away: Keyframe, home: Keyframe) => {
      animateFrames(element, direction === 'open' ? [away, home] : [home, away])
    }

    const animateChrome = (element: Element) => {
      const hidden = [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }]
      const shown = [{ opacity: 1 }, { opacity: 0, offset: 0.35 }, { opacity: 0 }]
      animateFrames(element, direction === 'open' ? hidden : shown, fadeTiming)
    }

    root.setAttribute(PAGE_MORPH, '')

    const moves = shared.flatMap(({ source, target, fit }) => {
      if (fit === 'title' && wrapped.some((entry) => entry.source === source)) return []

      const frames =
        fit === 'title' ? textFrames(source, target, 'text') : framesBetween(source, target, fit)

      return [[target.element, frames] as const]
    })

    for (const [element, frames] of moves) animate(element, ...frames)

    for (const { source, target } of wrapped) {
      animate(target.element, ...titleFrames(source, target))
      const clone = titleGhost(dialog, source)

      if (!clone) continue

      ghost = clone
      animateFrames(target.element, titleOpacity('compact', direction), fadeTiming)
      animateFrames(clone, titleOpacity('ghost', direction), fadeTiming)
    }

    for (const element of panel.querySelectorAll(CHROME)) animateChrome(element)

    for (const surface of [panel, ...panel.querySelectorAll('.player-canvas')])
      animate(
        surface,
        { backgroundColor: 'transparent' },
        { backgroundColor: getComputedStyle(surface).backgroundColor },
      )

    if (direction === 'open') {
      const current = running

      void Promise.allSettled(current.map((animation) => animation.finished)).then(() => {
        if (running === current) reset()
      })
    }
  }

  const closing = new MutationObserver(() => {
    if (!panel.hasAttribute('data-open') && dialog.matches(':popover-open')) play('close')
  })

  const onBeforeToggle = (event: Event) => {
    if (event instanceof ToggleEvent && event.newState === 'open')
      queueMicrotask(() => play('open'))
  }

  const onToggle = () => {
    if (!dialog.matches(':popover-open')) reset()
  }

  closing.observe(panel, { attributes: true, attributeFilter: ['data-open'] })
  dialog.addEventListener('beforetoggle', onBeforeToggle)
  dialog.addEventListener('toggle', onToggle)

  return () => {
    closing.disconnect()
    dialog.removeEventListener('beforetoggle', onBeforeToggle)
    dialog.removeEventListener('toggle', onToggle)
    reset()
  }
}

export const MorphFromPage = Mount.makeStream(
  'MorphFromPage',
  { args: {} },
  (element: HTMLElement) =>
    Stream.callback<never>(() =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const panel = element.closest<HTMLElement>('.player-panel')
          const dialog = element.closest<HTMLElement>('dialog')

          return panel && dialog && 'animate' in element ? morphPanel(panel, dialog) : null
        }),
        (stop) => Effect.sync(() => stop?.()),
      ),
    ),
)
