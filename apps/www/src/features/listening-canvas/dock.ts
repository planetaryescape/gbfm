import type { CanvasTrack } from './contracts'
import { element } from './dom'
import { rhythmLabel } from './rhythm'

const clock = (seconds: number) =>
  `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`

const appleLink = (track: CanvasTrack) =>
  track.links.apple
    ? { name: 'Apple Music', url: track.links.apple }
    : {
        name: 'Search Apple Music',
        url: `https://music.apple.com/search?term=${encodeURIComponent(
          `${track.title} ${track.artist.split(',')[0] ?? ''}`,
        )}`,
      }

export const createDock = (document: Document, lanes: HTMLElement) => {
  const button = (label: string, className = '') =>
    element(document, 'button', { type: 'button', class: className }, label)

  const title = element(document, 'h3')
  const artist = element(document, 'p')
  const prompt = element(document, 'p', { class: 'canvas-prompt' })
  const rhythm = element(document, 'p', { class: 'canvas-rhythm-note', hidden: true })
  const links = element(document, 'div', { class: 'canvas-links' })

  const player = element(
    document,
    'div',
    { class: 'canvas-player', hidden: true },
    element(document, 'div', { class: 'canvas-now' }, title, artist, prompt, rhythm, links),
    lanes,
  )

  const controls = {
    previous: button('Back'),
    play: button('Play', 'is-primary'),
    next: button('Next'),
    restart: button('Restart'),
    loop: button('Loop'),
    add: button('Add to playlist'),
    mute: button('Mute'),
    resetLayout: button('Reset layout'),
    overview: button('See it all'),
    playlist: button('Your playlist'),
  }

  const time = element(document, 'span', { class: 'canvas-time' })

  const volume = element(document, 'input', {
    type: 'range',
    min: '0',
    max: '1',
    step: '0.01',
    'aria-label': 'Volume',
  })

  const sound = element(document, 'div', { class: 'canvas-sound' }, time, controls.mute, volume)

  return {
    element: element(
      document,
      'div',
      { class: 'canvas-dock' },
      player,
      element(
        document,
        'div',
        { class: 'canvas-bar' },
        controls.previous,
        controls.play,
        controls.next,
        controls.restart,
        controls.loop,
        controls.add,
        sound,
        element(document, 'i'),
        controls.resetLayout,
        controls.overview,
        controls.playlist,
      ),
    ),
    controls,
    volume,
    sound,
    showTrack: (track: CanvasTrack) => {
      title.textContent = track.title
      artist.textContent = track.artist
      prompt.textContent = [track.prompt, track.observation].filter(Boolean).join(' ')
      prompt.hidden = prompt.textContent === ''
      rhythm.textContent = rhythmLabel(track.rhythm)
      rhythm.hidden = rhythm.textContent === ''
      links.replaceChildren(
        ...[
          { name: 'Spotify', url: track.links.spotify },
          appleLink(track),
          { name: 'Deezer', url: track.links.deezer },
        ].flatMap(({ name, url }) =>
          url
            ? [
                element(
                  document,
                  'a',
                  { href: url, target: '_blank', rel: 'noopener noreferrer' },
                  name,
                ),
              ]
            : [],
        ),
      )
      player.hidden = false
    },
    showTime: (seconds: number, length: number) => {
      const text = `${clock(seconds)} / ${clock(length)}`

      if (time.textContent !== text) time.textContent = text
    },
  }
}
