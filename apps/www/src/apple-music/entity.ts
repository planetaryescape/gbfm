export interface AppleMusicEntity {
  readonly kind: 'song' | 'album' | 'playlist'
  readonly id: string
}

export const appleMusicEntityFromUrl = (source: string): AppleMusicEntity | null => {
  const url = URL.parse(source)

  if (
    !url ||
    url.protocol !== 'https:' ||
    url.hostname !== 'music.apple.com' ||
    url.username ||
    url.password ||
    url.port ||
    url.hash
  )
    return null

  const match = /^\/[a-z]{2}\/(song|album|playlist)\/(?:[^/]+\/)?([^/]+)\/?$/.exec(url.pathname)
  const kind = match?.[1]
  const id = match?.[2]

  if (!id || (kind !== 'song' && kind !== 'album' && kind !== 'playlist')) return null

  const selections = url.searchParams.getAll('i')

  if (selections.length > 1) return null
  const selected = selections[0]

  if (selected !== undefined) {
    if (kind !== 'album' || !/^[1-9][0-9]*$/.test(selected)) return null

    return { kind: 'song', id: selected }
  }

  if (kind === 'playlist') return /^pl\.[a-zA-Z0-9-]+$/.test(id) ? { kind, id } : null

  return /^[1-9][0-9]*$/.test(id) ? { kind, id } : null
}
