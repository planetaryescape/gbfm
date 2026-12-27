import { morphPanel } from '../../src/features/player/morph'

const dialog = document.querySelector<HTMLDialogElement>('#fullscreen-player')

const panel = document.querySelector<HTMLElement>('.player-panel')

const openButton = document.querySelector<HTMLButtonElement>(
  '.mix-progress [aria-label="Open full player"]',
)

const closeButton = document.querySelector<HTMLButtonElement>('.player-collapse')

if (!dialog || !panel || !openButton || !closeButton)
  throw new Error('Missing player morph fixture elements')

morphPanel(panel, dialog)

const close = () => {
  panel.removeAttribute('data-open')

  requestAnimationFrame(() => {
    void Promise.allSettled(panel.getAnimations().map((animation) => animation.finished)).then(
      () => {
        if (!panel.hasAttribute('data-open')) dialog.hidePopover()
      },
    )
  })
}

openButton.addEventListener('click', () => {
  panel.setAttribute('data-open', '')
  dialog.showPopover()
})

closeButton.addEventListener('click', close)

dialog.addEventListener('keydown', (event) => {
  if (event.key === 'Escape') close()
})
