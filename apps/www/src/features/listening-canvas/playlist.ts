import type { CanvasTrack } from './contracts'
import { element } from './dom'
import type { CanvasStorage } from './storage'

interface PlaylistOptions {
  readonly tracks: ReadonlyArray<CanvasTrack>
  readonly storage: CanvasStorage['playlist']
  readonly artwork: (id: string) => string
  readonly copy: (text: string, done: string) => void
  readonly onChange: () => void
}

export const createPlaylist = (document: Document, options: PlaylistOptions) => {
  const { tracks } = options
  const byId = new Map(tracks.map((track) => [track.id, track]))
  let ids = options.storage.read().filter((id) => byId.has(id))

  const panel = element(document, 'aside', {
    class: 'canvas-playlist',
    'aria-label': 'Your playlist',
    hidden: true,
  })

  const chosen = () =>
    ids.flatMap((id) => {
      const track = byId.get(id)

      return track ? [track] : []
    })

  const action = (label: string, className: string, onClick: () => void) => {
    const button = element(document, 'button', { type: 'button', class: className }, label)
    button.addEventListener('click', onClick)

    return button
  }

  const row = (track: CanvasTrack) => {
    const remove = action('Remove', '', () => keep(ids.filter((id) => id !== track.id)))
    remove.setAttribute('aria-label', `Remove ${track.title}`)

    return element(
      document,
      'li',
      {},
      element(document, 'img', { src: options.artwork(track.id), alt: '' }),
      element(
        document,
        'div',
        {},
        element(document, 'b', {}, track.title),
        element(document, 'span', {}, track.artist),
      ),
      remove,
    )
  }

  const draw = () => {
    const actions = element(document, 'div', { class: 'canvas-playlist-actions' })

    if (ids.length > 0)
      actions.append(
        action('Copy for Spotify', 'is-primary', () =>
          options.copy(
            chosen()
              .map((track) => track.links.spotify)
              .join('\n'),
            'Copied. Open a playlist in the Spotify desktop app and paste.',
          ),
        ),
      )

    if (ids.length < tracks.length)
      actions.append(
        action('Add the whole walk', '', () =>
          keep([...new Set([...ids, ...tracks.map((track) => track.id)])]),
        ),
      )

    panel.replaceChildren(
      element(document, 'h2', {}, 'Your playlist'),
      ...(ids.length > 0
        ? []
        : [
            element(
              document,
              'p',
              {},
              'Nothing here yet. Add tracks as you listen, or take the whole walk.',
            ),
          ]),
      element(document, 'ol', {}, ...chosen().map(row)),
      actions,
    )
  }

  const keep = (next: ReadonlyArray<string>) => {
    ids = [...next]
    options.storage.write(ids)
    draw()
    options.onChange()
  }

  draw()

  return {
    element: panel,
    size: () => ids.length,
    has: (id: string) => ids.includes(id),
    toggle: (id: string) =>
      keep(ids.includes(id) ? ids.filter((other) => other !== id) : [...ids, id]),
    open: () => !panel.hidden,
    setOpen: (open: boolean) => {
      panel.hidden = !open
    },
  }
}
