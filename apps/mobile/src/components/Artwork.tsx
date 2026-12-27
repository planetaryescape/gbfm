import { useState } from 'react'
import { Image, View } from 'react-native'

import { artworkFor, ArtworkSource } from '@/music/artwork'
import { textureAt } from '@/music/textures'
import { radii } from '@/theme/shape'

import { CachedImage } from './CachedImage'

const fill = { width: '100%', height: '100%' } as const

type ArtworkProps = {
  readonly slug: string
  readonly thumbnailUrl: string | null | undefined
  readonly showThumbnailUrl?: string | null | undefined
  readonly draft?: boolean | undefined
  readonly size?: number
  readonly radius?: number
  readonly accessibilityLabel?: string
}

export function Artwork({
  size,
  radius = size && size <= 80 ? radii.thumbnail : radii.artwork,
  accessibilityLabel,
  ...mix
}: ArtworkProps) {
  const [failedUri, setFailedUri] = useState<string | null>(null)
  const chosen = artworkFor(mix)

  const source =
    ArtworkSource.$is('Remote')(chosen) && chosen.uri === failedUri
      ? artworkFor({ slug: mix.slug, thumbnailUrl: null })
      : chosen

  return (
    <View
      accessible={accessibilityLabel !== undefined}
      accessibilityRole='image'
      accessibilityLabel={accessibilityLabel}
      style={{
        width: size ?? '100%',
        height: size,
        aspectRatio: 1,
        borderRadius: radius,
        overflow: 'hidden',
      }}>
      {ArtworkSource.$match(source, {
        Remote: ({ uri }) => (
          <CachedImage
            uri={uri}
            targetWidth={size ? size * 3 : 1080}
            onError={() => setFailedUri(uri)}
            resizeMode='cover'
            style={fill}
          />
        ),
        Texture: ({ index }) => <Image source={textureAt(index)} resizeMode='cover' style={fill} />,
      })}
    </View>
  )
}
