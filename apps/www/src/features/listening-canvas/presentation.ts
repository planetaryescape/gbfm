import { hasCanvas } from './registry'

interface CanvasPresentationInput {
  readonly kind: string
  readonly url: string
  readonly name: string | undefined
  readonly slug: string
  readonly preview: boolean
}

export const canvasPresentation = (input: CanvasPresentationInput) => {
  if (input.kind !== 'editorial') return null

  const location = new URL(input.url)
  const layout = location.searchParams.get('layout')
  const isPreview = input.preview && layout === 'boneless'
  const name = isPreview ? 'boneless' : input.name

  if (!name || !hasCanvas(name)) return null

  const href = (layout: string | null) => {
    const target = new URL(location)

    if (layout === null) target.searchParams.delete('layout')
    else target.searchParams.set('layout', layout)

    return `${target.pathname}${target.search}${target.hash}`
  }

  return {
    name,
    active: layout !== 'text',
    mediaBase: isPreview
      ? '/canvas-media'
      : `/api/content/posts/${encodeURIComponent(input.slug)}/canvas`,
    textHref: href('text'),
    mapHref: href(null),
  }
}
