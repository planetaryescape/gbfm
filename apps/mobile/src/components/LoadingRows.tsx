import { type DimensionValue, View } from 'react-native'

import { useThemeColors } from '@/theme/colors'

export function LoadingBlock({
  width = '100%',
  height,
  radius = 6,
}: {
  readonly width?: DimensionValue
  readonly height: number
  readonly radius?: number
}) {
  const colors = useThemeColors()

  return <View style={{ width, height, borderRadius: radius, backgroundColor: colors.fill }} />
}

export function LoadingRows({ count = 6 }: { readonly count?: number }) {
  const colors = useThemeColors()

  return (
    <View accessible accessibilityRole='progressbar' accessibilityLabel='Loading'>
      {Array.from({ length: count }, (_, index) => (
        <View
          key={index}
          style={{
            height: 60,
            flexDirection: 'row',
            alignItems: 'center',
            borderBottomWidth: 1,
            borderBottomColor: colors.line,
          }}>
          <View style={{ flex: 1, gap: 8 }}>
            <LoadingBlock width='50%' height={14} />
            <LoadingBlock width='34%' height={10} />
          </View>
          <LoadingBlock width={36} height={24} />
        </View>
      ))}
    </View>
  )
}
