import { showArtwork, tint } from './artwork-image'
import type { CanvasTrack } from './contracts'
import { controlIcon } from './control-icon'
import { element } from './dom'
import { rhythmLabel, type CanvasRhythm } from './rhythm'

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

const analysisLabel = (rhythm: CanvasRhythm | undefined) => {
  const label = rhythmLabel(rhythm)
  const estimate = label && !label.includes('(estimate)') ? `${label} (estimate)` : label
  const hasOptions = (rhythm?.pulseOptions?.length ?? 0) > 1
  const hasMeter = rhythm?.status === 'candidate' && rhythm.beatsPerBar !== null

  return [estimate, hasOptions || hasMeter ? '' : 'Meter unresolved'].filter(Boolean).join(' · ')
}

export const createDock = (
  document: Document,
  lanes: HTMLElement,
  zoom: HTMLElement,
  textHref: string,
) => {
  const button = (label: string, className = '') =>
    element(document, 'button', { type: 'button', class: `btn btn-quiet ${className}` }, label)

  const iconButton = (
    label: string,
    icon: Parameters<typeof controlIcon>[1],
    className = 'btn-quiet',
  ) =>
    element(
      document,
      'button',
      {
        type: 'button',
        class: `btn canvas-icon-button ${className}`,
        'aria-label': label,
        title: label,
      },
      controlIcon(document, icon),
    )

  const controls = {
    previous: iconButton('Restart or previous track', 'previous', 'btn-quiet canvas-step'),
    play: iconButton('Play', 'play', 'btn-primary is-primary canvas-step'),
    next: iconButton('Next track', 'next', 'btn-quiet canvas-step'),
    loop: iconButton('Repeat', 'loop', 'btn-quiet canvas-step'),
    add: iconButton('Save track', 'save', 'btn-quiet canvas-save'),
    mute: iconButton('Mute', 'volume'),
    resetLayout: button('Reset layout'),
    clearTrail: button('Clear trail'),
    overview: button('See the whole map'),
    playlist: button('Saved tracks'),
    closer: button('Stems', 'canvas-closer'),
    compare: button('Without drums', 'canvas-compare'),
  }

  controls.play.setAttribute('aria-keyshortcuts', 'Space')
  controls.next.setAttribute('aria-keyshortcuts', 'ArrowRight')
  controls.next.title = 'Next track (→)'
  controls.previous.setAttribute('aria-keyshortcuts', 'ArrowLeft')
  controls.previous.title = 'Restart or previous track (←)'
  controls.loop.setAttribute('aria-keyshortcuts', 'R')
  controls.loop.title = 'Repeat (R)'

  controls.closer.setAttribute('aria-controls', 'canvas-analysis')
  controls.closer.setAttribute('aria-expanded', 'false')
  controls.compare.setAttribute('aria-pressed', 'false')
  controls.closer.replaceChildren(
    controlIcon(document, 'stems'),
    element(document, 'span', { class: 'canvas-closer-label' }, 'Stems'),
  )
  controls.compare.replaceChildren(
    element(
      document,
      'span',
      { class: 'canvas-switch', 'aria-hidden': 'true' },
      element(document, 'i'),
    ),
    element(document, 'span', {}, 'Without drums'),
  )

  const disclosure = (label: string, className: string, body: HTMLElement) => {
    const summary = element(document, 'summary', { class: 'btn btn-quiet' }, label)

    if (label === 'More') {
      summary.setAttribute('aria-label', 'More actions')
      summary.setAttribute('title', 'More actions')
      summary.classList.add('btn-icon')
      summary.replaceChildren(controlIcon(document, 'more'))
    }

    const details = element(document, 'details', { class: className }, summary, body)

    const close = () => {
      details.open = false
      summary.focus()
    }

    details.addEventListener('keydown', (event) => {
      if (event.key === 'Escape' && details.open) close()
    })

    return { details, close }
  }

  const spinner = () =>
    element(
      document,
      'span',
      { class: 'canvas-spinner', 'aria-hidden': 'true' },
      element(document, 'i'),
      element(document, 'i'),
      element(document, 'i'),
    )

  const artworkImage = element(document, 'img', { class: 'canvas-art', alt: '' })
  const artworkFrame = element(document, 'div', { class: 'canvas-art-frame' }, artworkImage)
  const title = element(document, 'h3')
  const artist = element(document, 'p', { class: 'canvas-artist' })
  const links = element(document, 'div', { class: 'canvas-links' })

  const time = element(document, 'span', { class: 'canvas-time' })

  const player = element(
    document,
    'div',
    { class: 'canvas-player', hidden: true },
    artworkFrame,
    element(document, 'div', { class: 'canvas-now' }, title, artist, time),
    controls.add,
  )

  const rhythm = element(document, 'p', { class: 'canvas-rhythm-note' })

  const analysis = element(
    document,
    'div',
    {
      id: 'canvas-analysis',
      class: 'canvas-analysis',
      role: 'region',
      'aria-label': 'Track analysis',
    },
    element(
      document,
      'div',
      { class: 'canvas-analysis-heading' },
      rhythm,
      element(document, 'div', { class: 'canvas-analysis-tools' }, zoom, controls.compare),
    ),
    lanes,
  )

  const volume = element(document, 'input', {
    type: 'range',
    min: '0',
    max: '1',
    step: '0.01',
    'aria-label': 'Volume',
  })

  const more = disclosure(
    'More',
    'canvas-more',
    element(
      document,
      'div',
      { class: 'canvas-popover canvas-menu' },
      element(document, 'div', { class: 'canvas-volume' }, controls.mute, volume),
      element(
        document,
        'div',
        { class: 'canvas-menu-group' },
        controls.playlist,
        controls.overview,
        controls.resetLayout,
        controls.clearTrail,
        element(document, 'a', { class: 'btn btn-quiet', href: textHref }, 'Read as text'),
      ),
      element(document, 'div', { class: 'canvas-menu-group' }, links),
    ),
  )

  for (const control of [
    controls.playlist,
    controls.overview,
    controls.resetLayout,
    controls.clearTrail,
  ])
    control.addEventListener('click', (event) => {
      if (event.detail === 0) more.close()
      else more.details.open = false
    })

  const study = element(document, 'div', { class: 'canvas-study', hidden: true }, controls.closer)

  const dock = element(
    document,
    'div',
    { class: 'canvas-dock canvas-controls', hidden: true },
    analysis,
  )

  const bar = element(
    document,
    'div',
    { class: 'canvas-bar canvas-controls' },
    player,
    element(
      document,
      'div',
      { class: 'canvas-transport', role: 'group', 'aria-label': 'Playback' },
      controls.play,
      controls.previous,
      controls.next,
      controls.loop,
    ),
    element(document, 'div', { class: 'canvas-actions' }, study, more.details),
  )

  const expanded = () => !dock.hidden

  const setExpanded = (open: boolean) => {
    dock.hidden = !open
    controls.closer.setAttribute('aria-expanded', String(open))
  }

  controls.closer.addEventListener('click', () => setExpanded(!expanded()))

  return {
    element: dock,
    bar,
    controls,
    volume,
    menu: more.details,
    expanded,
    setExpanded,
    showPlayback: (playing: boolean, loading: boolean, muted: boolean, leftOff?: string) => {
      const settled = playing ? 'Pause' : 'Play'
      const transport = loading ? 'Stop loading' : settled
      const startLabel = leftOff === undefined ? 'Start listening' : `Continue: ${leftOff}`
      const playLabel = player.hidden ? startLabel : transport

      if (controls.play.getAttribute('aria-label') !== playLabel) {
        controls.play.replaceChildren(
          loading ? spinner() : controlIcon(document, playing ? 'pause' : 'play'),
        )
        controls.play.setAttribute('aria-label', playLabel)
        controls.play.title = `${playLabel} (Space)`
        controls.play.dataset.label = playLabel
      }

      const muteLabel = muted ? 'Unmute' : 'Mute'

      if (controls.mute.getAttribute('aria-label') !== muteLabel) {
        controls.mute.replaceChildren(controlIcon(document, muted ? 'muted' : 'volume'))
        controls.mute.setAttribute('aria-label', muteLabel)
        controls.mute.title = muteLabel
      }
    },
    showTrack: (track: CanvasTrack, artwork?: string) => {
      artworkFrame.hidden = !artwork
      artworkFrame.style.setProperty('--canvas-tint', tint(track.rgb))

      if (artwork) showArtwork(artworkImage, artwork)

      title.textContent = track.title
      title.title = track.title
      artist.textContent = track.artist
      artist.title = track.artist
      rhythm.textContent = analysisLabel(track.rhythm)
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
      study.hidden = false
      bar.setAttribute('data-started', '')
    },
    showLoading: ({ arrived, total }: { readonly arrived: number; readonly total: number }) => {
      time.textContent = total > 1 ? `Loading stems ${arrived}/${total}` : 'Loading audio'
    },
    showTime: (seconds: number, length: number) => {
      const text = `${clock(seconds)} / ${clock(length)}`

      if (time.textContent !== text) time.textContent = text
    },
  }
}
