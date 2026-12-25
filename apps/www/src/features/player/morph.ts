import { Mount } from '@effect/ui'
import { Effect, Stream } from 'effect'

const MORPH = 'data-morph'

const PAGE_MORPH = 'data-player-morph'

const DURATION = 520

const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

type Fit = 'box' | 'icon' | 'width' | 'text' | 'line' | 'start' | 'end'

const PLAY = ':is([aria-label="Play"], [aria-label="Pause"])'

const SHARED: ReadonlyArray<readonly [source: string, target: string, fit: Fit]> = [
  ['header .artwork', '.player-artwork', 'box'],
  ['header h1', '.player-title', 'text'],
  [`header ${PLAY}`, `.player-transport ${PLAY}`, 'box'],
  [`header ${PLAY} svg`, `.player-transport ${PLAY} svg`, 'icon'],
  ['.mix-progress .player-scrubber-desktop', '.player-deck .player-scrubber-desktop', 'width'],
  ['.mix-progress .player-scrubber-desktop', '.player-deck .hill-scrubber', 'width'],
  ['.mix-progress-readout > :first-child', '.player-readout-elapsed', 'start'],
  ['.mix-progress-readout > :last-child', '.player-readout-remaining', 'end'],
  ['.mix-progress-title', '.player-readout-title', 'line'],
  ['.mix-progress-artist', '.player-readout-artist', 'line'],
]

const CHROME =
  '.player-drag-header, .player-creators, .player-details > :not(:first-child), .player-transport button:not([aria-label="Play"], [aria-label="Pause"]), .player-footer, .player-tracklist-header'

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

  if (fit === 'icon') {
    const button = buttonWidth(source.element) / buttonWidth(target.element)

    return [{ scale: String(from.width / to.width / button) }, { scale: '1' }]
  }

  if (fit === 'width') {
    const curved = target.element.matches('.hill-scrubber')

    return [
      {
        translate: `${from.left - to.left}px ${dy}px`,
        width: `${from.width}px`,
        opacity: curved ? 0 : 1,
      },
      { translate: '0px', width: `${to.width}px`, opacity: 1 },
    ]
  }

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

const morphPanel = (panel: HTMLElement, dialog: HTMLElement) => {
  const root = panel.ownerDocument.documentElement
  let running: Array<Animation> = []

  const reset = () => {
    for (const animation of running) animation.cancel()
    running = []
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

    const timing: KeyframeAnimationOptions = {
      duration: DURATION,
      easing: EASING,
      fill: direction === 'open' ? 'backwards' : 'forwards',
    }

    const animate = (element: Element, away: Keyframe, home: Keyframe) => {
      const frames = direction === 'open' ? [away, home] : [home, away]
      const animation = element.animate(frames, timing)
      running.push(animation)
    }

    const animateChrome = (element: Element) => {
      const hidden = [{ opacity: 0 }, { opacity: 0, offset: 0.45 }, { opacity: 1 }]
      const shown = [{ opacity: 1 }, { opacity: 0, offset: 0.35 }, { opacity: 0 }]
      running.push(
        element.animate(direction === 'open' ? hidden : shown, { ...timing, easing: 'linear' }),
      )
    }

    root.setAttribute(PAGE_MORPH, '')

    const moves = shared.map(
      ({ source, target, fit }) => [target.element, framesBetween(source, target, fit)] as const,
    )

    for (const [element, frames] of moves) animate(element, ...frames)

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
