import { Pressable, ScrollView } from 'react-native'

import { controlHeight } from '@/theme/shape'

import { AppText } from './AppText'

export function TextTabs<Value extends string>({
  tabs,
  selected,
  onSelect,
}: {
  readonly tabs: ReadonlyArray<{ readonly value: Value; readonly label: string }>
  readonly selected: Value
  readonly onSelect: (value: Value) => void
}) {
  return (
    <ScrollView
      horizontal
      accessibilityRole='tablist'
      showsHorizontalScrollIndicator={false}
      style={{ flexGrow: 0 }}
      contentContainerStyle={{ gap: 20 }}>
      {tabs.map(({ value, label }) => (
        <Pressable
          key={value}
          accessibilityRole='tab'
          accessibilityState={{ selected: value === selected }}
          onPress={() => onSelect(value)}
          style={{ minHeight: controlHeight, justifyContent: 'center' }}>
          <AppText variant='headline' tone={value === selected ? 'ink' : 'dim'}>
            {label}
          </AppText>
        </Pressable>
      ))}
    </ScrollView>
  )
}
