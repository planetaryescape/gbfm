export type ImageFormat = 'avif' | 'webp' | 'jpeg'

export const IMAGE_WIDTH_RUNGS = [64, 160, 320, 640, 1280, 2048] as const

export const IMAGE_QUALITY_RUNGS = [25, 80] as const

export type ImageWidthRung = (typeof IMAGE_WIDTH_RUNGS)[number]

export type ImageQualityRung = (typeof IMAGE_QUALITY_RUNGS)[number]

export interface ImageOptions {
  readonly width: ImageWidthRung
  readonly quality: ImageQualityRung
  readonly format: ImageFormat
}

const isImageFormat = (value: string): value is ImageFormat =>
  value === 'avif' || value === 'webp' || value === 'jpeg'

export const snapImageWidth = (width: number): ImageWidthRung =>
  IMAGE_WIDTH_RUNGS.find((rung) => rung >= width) ?? 2048

export const snapImageQuality = (quality: number): ImageQualityRung => (quality <= 40 ? 25 : 80)

export const parseImageOptions = (url: URL): ImageOptions | null => {
  const width = Number(url.searchParams.get('w'))
  const quality = Number(url.searchParams.get('q') ?? '80')
  const format = url.searchParams.get('f') ?? 'webp'

  if (!Number.isInteger(width) || width < 1 || width > 2048) return null

  if (!Number.isInteger(quality) || quality < 1 || quality > 100) return null

  if (!isImageFormat(format)) return null

  return {
    width: snapImageWidth(width),
    quality: snapImageQuality(quality),
    format,
  }
}

const contentTypes = {
  avif: 'image/avif',
  webp: 'image/webp',
  jpeg: 'image/jpeg',
} satisfies Record<ImageFormat, 'image/avif' | 'image/webp' | 'image/jpeg'>

export const toContentType = (format: ImageFormat) => contentTypes[format]
