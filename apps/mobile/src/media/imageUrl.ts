export interface CdnImageOptions {
  readonly width: number
  readonly quality?: number
  readonly format?: 'webp' | 'jpeg'
}

export interface ProgressiveImageSources {
  readonly previewUri: string | null
  readonly fullUri: string
  readonly progressive: boolean
}

const isPrivatePath = (pathname: string) => pathname.includes('/user-content/private/')

export const cdnImageUrl = (src: string, options: CdnImageOptions): string => {
  let url: URL

  try {
    url = new URL(src)
  } catch {
    return src
  }

  if (url.hostname !== 'cdn.goosebumps.fm' || isPrivatePath(url.pathname)) return src

  const clampedWidth = Math.max(16, Math.min(2048, Math.round(options.width)))
  const clampedQuality = Math.max(10, Math.min(100, Math.round(options.quality ?? 80)))

  url.searchParams.set('w', String(clampedWidth))
  url.searchParams.set('q', String(clampedQuality))
  url.searchParams.set('f', options.format ?? 'webp')

  return url.toString()
}

export const progressiveImageSources = (
  src: string,
  targetWidth: number,
): ProgressiveImageSources => {
  const fullUri = cdnImageUrl(src, { width: targetWidth, quality: 80, format: 'webp' })

  if (fullUri === src) {
    return {
      previewUri: null,
      fullUri: src,
      progressive: false,
    }
  }

  const previewWidth = Math.min(64, Math.max(24, Math.round(targetWidth / 8)))
  const previewUri = cdnImageUrl(src, { width: previewWidth, quality: 25, format: 'webp' })

  return {
    previewUri,
    fullUri,
    progressive: previewUri !== fullUri,
  }
}
