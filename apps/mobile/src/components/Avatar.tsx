import { View } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

import { AppText } from './AppText'
import { CachedImage } from './CachedImage'

export function Avatar({
  name,
  uri,
  size = 36,
}: {
  readonly name: string
  readonly uri: string | null | undefined
  readonly size?: number
}) {
  const colors = useThemeColors()

  if (uri)
    return (
      <CachedImage
        uri={uri}
        targetWidth={size * 3}
        style={{ width: size, height: size, borderRadius: radii.round }}
      />
    )

  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: radii.round,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: colors.fill,
      }}>
      <AppText allowFontScaling={false} style={{ fontSize: size * 0.42, lineHeight: size * 0.55 }}>
        {name.trim().charAt(0).toUpperCase()}
      </AppText>
    </View>
  )
}
