import { MenuView, type MenuState } from '@expo/ui/community/menu'
import { Stack } from 'expo-router'
import { Platform, View } from 'react-native'

import { GlassRound } from '@/components/GlassButton'

type TagFilterProps = {
  readonly tags: ReadonlyArray<string>
  readonly selected: string | null
  readonly onSelect: (tag: string | null) => void
}

const LABEL = 'Filter by tag'

const EVERY_MIX = 'All mixes'

const menuState = (selected: boolean): MenuState => (selected ? 'on' : 'off')

function TagMenu({ tags, selected, onSelect }: TagFilterProps) {
  return (
    <MenuView
      actions={[
        { id: '', title: EVERY_MIX, state: menuState(selected === null) },
        ...tags.map((tag) => ({
          id: tag,
          title: tag,
          state: menuState(tag === selected),
        })),
      ]}
      onPressAction={({ nativeEvent }) => onSelect(nativeEvent.event || null)}>
      <View accessible accessibilityRole='button' accessibilityLabel={LABEL}>
        <GlassRound symbol='filter' />
      </View>
    </MenuView>
  )
}

export function TagFilter({ tags, selected, onSelect }: TagFilterProps) {
  if (tags.length === 0) return null

  if (Platform.OS !== 'ios')
    return (
      <Stack.Screen
        options={{
          headerRight: () => <TagMenu tags={tags} selected={selected} onSelect={onSelect} />,
        }}
      />
    )

  return (
    <Stack.Toolbar placement='right'>
      <Stack.Toolbar.Menu
        icon='line.3.horizontal.decrease'
        accessibilityLabel={LABEL}
        title={LABEL}>
        <Stack.Toolbar.MenuAction isOn={selected === null} onPress={() => onSelect(null)}>
          {EVERY_MIX}
        </Stack.Toolbar.MenuAction>
        {tags.map((tag) => (
          <Stack.Toolbar.MenuAction key={tag} isOn={tag === selected} onPress={() => onSelect(tag)}>
            {tag}
          </Stack.Toolbar.MenuAction>
        ))}
      </Stack.Toolbar.Menu>
    </Stack.Toolbar>
  )
}
