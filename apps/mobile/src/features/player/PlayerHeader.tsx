import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { GlassRoundButton } from '@/components/GlassButton'
import { type MenuItem, OverflowMenu } from '@/components/OverflowMenu'

export function PlayerHeader({
  title,
  isPrivate,
  items,
  onCollapse,
}: {
  readonly title: string
  readonly isPrivate: boolean
  readonly items: ReadonlyArray<MenuItem>
  readonly onCollapse: () => void
}) {
  return (
    <View
      style={{
        minHeight: 64,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 10,
        paddingVertical: 10,
      }}>
      <View style={{ flex: 1 }}>
        <AppText variant='label' numberOfLines={1} maxFontSizeMultiplier={2}>
          {title}
        </AppText>
        {isPrivate ? (
          <AppText variant='caption' tone='dim' maxFontSizeMultiplier={2}>
            Private draft
          </AppText>
        ) : null}
      </View>
      <OverflowMenu items={items} label='Player menu' />
      <GlassRoundButton symbol='collapse' label='Close player' onPress={onCollapse} />
    </View>
  )
}
