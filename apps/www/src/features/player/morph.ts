import { Mount } from '@effect/ui'
import { Effect, Stream } from 'effect'

const MORPH = 'data-morph'

const PAGE_MORPH = 'data-player-morph'

const DURATION = 520

const EASING = 'cubic-bezier(0.22, 1, 0.36, 1)'

type Fit = 'box' | 'width' | 'text' | 'corner' | 'centre'

const SHARED: ReadonlyArray<readonly [source: string, target: string, fit: Fit]> = [
  ['header .artwork', '.player-artwork', 'box'],
  ['header h1', '.player-title', 'text'],
  [
    'header :is([aria-label="Play"], [aria-label="Pause"])',
    '.player-transport :is([aria-label="Play"], [aria-label="Pause"])',
    'box',
  ],
  ['.mix-progress .player-scrubber-desktop', '.player-deck .player-scrubber-desktop', 'width'],
  ['.mix-progress-readout', '.player-readout', 'centre'],
  ['.mix-tracklist .player-tracklist-items', '.player-tracklist .player-tracklist-items', 'corner'],
]

const CHROME =
  '.player-drag-header, .player-creators, .player-details > :not(:first-child), .player-transport button:not([aria-label="Play"], [aria-label="Pause"]), .player-footer, .player-tracklist-header, .hill-scrubber'

const visibleBox = (root: ParentNode, selector: string) => {
  for (const element of root.querySelectorAll<HTMLElement>(selector)) {
    const box = element.getBoundingClientRect()

    if (box.width > 0 && box.height > 0 && box.bottom > 0 && box.top < window.innerHeight)
      return { element, box }
  }

  return null
}

const offsetFrom = (
  source: { readonly element: HTMLElement; readonly box: DOMRect },
  target: { readonly element: HTMLElement; readonly box: DOMRect },
  fit: Fit,
) => {
  const from = source.box
  const to = target.box
  const centreY = from.top + from.height / 2 - (to.top + to.height / 2)
  const centreX = from.left + from.width / 2 - (to.left + to.width / 2)

  if (fit === 'centre') return { translate: `${centreX}px ${centreY}px`, scale: '1' }

  if (fit === 'corner')
    return { translate: `${from.left - to.left}px ${from.top - to.top}px`, scale: '1' }

  if (fit === 'text') {
    const size = (element: HTMLElement) => Number.parseFloat(getComputedStyle(element).fontSize)
    const scale = size(source.element) / size(target.element)

    return {
      translate: `${from.left - to.left + (to.width * (scale - 1)) / 2}px ${centreY}px`,
      scale: String(scale),
    }
  }

  return {
    translate: `${centreX}px ${centreY}px`,
    scale: `${from.width / to.width} ${fit === 'box' ? from.height / to.height : 1}`,
  }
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

    for (const { source, target, fit } of shared)
      animate(target.element, offsetFrom(source, target, fit), { translate: '0px', scale: '1' })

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
