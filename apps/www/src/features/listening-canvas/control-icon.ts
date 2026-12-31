import { glyphMarkup } from '../../ui/icons'

const glyphNames = {
  play: 'mediaPlay',
  pause: 'pause',
  previous: 'skipBack',
  next: 'skipForward',
  restart: 'seekBack',
  loop: 'refresh',
  volume: 'volume',
  muted: 'volumeOff',
  stems: 'tabs',
  more: 'more',
  save: 'heart',
} as const

export const controlIcon = (document: Document, name: keyof typeof glyphNames) => {
  const template = document.createElement('template')

  template.innerHTML = glyphMarkup(glyphNames[name], 'canvas-control-icon')

  return template.content
}
