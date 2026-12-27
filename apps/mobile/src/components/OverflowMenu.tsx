import { MenuView } from '@expo/ui/community/menu'
import { Stack } from 'expo-router'
import { Platform, View } from 'react-native'

import { GlassRound } from './GlassButton'

export type MenuItem = {
  readonly title: string
  readonly onPress: () => void
  readonly destructive?: boolean
  readonly disabled?: boolean
}

type OverflowMenuProps = {
  readonly items: ReadonlyArray<MenuItem>
  readonly label?: string
}

export function OverflowMenu({ items, label = 'More' }: OverflowMenuProps) {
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
        <GlassRound symbol='more' />
      </View>
    </MenuView>
  )
}

export function HeaderOverflowMenu({ items, label = 'More' }: OverflowMenuProps) {
  if (Platform.OS !== 'ios')
    return (
      <Stack.Screen options={{ headerRight: () => <OverflowMenu items={items} label={label} /> }} />
    )

  return (
    <Stack.Toolbar placement='right'>
      <Stack.Toolbar.Menu icon='ellipsis' accessibilityLabel={label}>
        {items.map(({ title, onPress, destructive = false, disabled = false }) => (
          <Stack.Toolbar.MenuAction
            key={title}
            onPress={onPress}
            destructive={destructive}
            disabled={disabled}>
            {title}
          </Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  )
}
