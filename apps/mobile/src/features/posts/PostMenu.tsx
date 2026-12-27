import { MenuView } from '@expo/ui/community/menu'
import type { PropsWithChildren } from 'react'
import { View } from 'react-native'

import type { MenuItem } from '@/components/OverflowMenu'
import { Symbol } from '@/components/Symbol'
import { SwipeExclusion } from '@/components/Tweets/SwipeExclusion'
import { useThemeColors } from '@/theme/colors'
import { controlHeight } from '@/theme/shape'

type PostMenuProps = {
  readonly items: ReadonlyArray<MenuItem>
  readonly label: string
}

export function PostMenu({ items, label, children }: PropsWithChildren<PostMenuProps>) {
  return (
    <MenuView
      actions={items.map(({ title, destructive = false, disabled = false }) => ({
        id: title,
        title,
        attributes: { destructive, disabled },
      }))}
      onPressAction={({ nativeEvent }) =>
        items.find((item) => item.title === nativeEvent.event)?.onPress()
      }>
      <View accessible accessibilityRole='button' accessibilityLabel={label}>
        {children}
      </View>
    </MenuView>
  )
}

export function QuietMenu({ items, label }: PostMenuProps) {
  const colors = useThemeColors()

  if (items.length === 0) return null

  return (
    <SwipeExclusion>
      <PostMenu items={items} label={label}>
        <View
          style={{
            width: controlHeight,
            height: controlHeight,
            alignItems: 'center',
            justifyContent: 'center',
          }}>
          <Symbol name='more' color={colors.dim} />
        </View>
      </PostMenu>
    </SwipeExclusion>
  )
}
