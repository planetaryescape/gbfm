import type { ComponentProps } from 'react'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { parseMixTitle } from '@/music/mixTitle'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

export function PlayerArtwork({
  title,
  ...artwork
}: ComponentProps<typeof Artwork> & { readonly title: string }) {
  const colors = useThemeColors()

  if (!artwork.draft) return <Artwork {...artwork} />

  const number = parseMixTitle(title).number

  return (
    <View
      accessible
      accessibilityLabel='Private preview. No artwork.'
      style={{
        width: artwork.size ?? '100%',
        height: artwork.size,
        aspectRatio: 1,
        alignItems: 'center',
        justifyContent: 'center',
        borderWidth: 1,
        borderStyle: 'dashed',
        borderColor: colors.dim,
        borderRadius: artwork.radius ?? radii.artwork,
        backgroundColor: colors.background,
      }}>
      <AppText
        variant='mixNumber'
        style={{ fontSize: artwork.size ? 16 : 72, lineHeight: artwork.size ? 22 : 90 }}>
        {number ?? 'P'}
      </AppText>
    </View>
  )
}
