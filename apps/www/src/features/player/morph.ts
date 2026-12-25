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

const buttonWidth = (element: Element) =>
  element.closest('button')?.getBoundingClientRect().width ?? 1

const fontSize = (element: Element) => Number.parseFloat(getComputedStyle(element).fontSize)

const framesBetween = (source: Box, target: Box, fit: Fit): readonly [Keyframe, Keyframe] => {
  const from = source.box
  const to = target.box
  const dx = from.left + from.width / 2 - (to.left + to.width / 2)
  const dy = from.top + from.height / 2 - (to.top + to.height / 2)
  const home = { translate: '0px', scale: '1' }

  if (fit === 'icon') {
    const button = buttonWidth(source.element) / buttonWidth(target.element)

    return [{ scale: String(from.width / to.width / button) }, { scale: '1' }]
  }

  if (fit === 'width')
    return [
      { translate: `${from.left - to.left}px ${dy}px`, width: `${from.width}px` },
      { translate: '0px', width: `${to.width}px` },
    ]

  if (fit === 'start')
    return [{ translate: `${from.left - to.left}px ${from.top - to.top}px` }, { translate: '0px' }]

  if (fit === 'end')
    return [
      { translate: `${from.right - to.right}px ${from.top - to.top}px` },
      { translate: '0px' },
    ]

  if (fit === 'line')
    return [
      {
        translate: `${dx}px ${dy}px`,
        scale: String(fontSize(source.element) / fontSize(target.element)),
      },
      home,
    ]

  if (fit === 'text') {
    const scale = fontSize(source.element) / fontSize(target.element)

    return [
      {
        translate: `${from.left - to.left + (to.width * (scale - 1)) / 2}px ${dy}px`,
        scale: String(scale),
      },
      home,
    ]
  }

  return [
    { translate: `${dx}px ${dy}px`, scale: `${from.width / to.width} ${from.height / to.height}` },
    home,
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
