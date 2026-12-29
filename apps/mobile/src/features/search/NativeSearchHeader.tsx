import { Stack } from 'expo-router'
import { type RefObject, useCallback } from 'react'
import type { SearchBarCommands, SearchBarProps } from 'react-native-screens'

import { useThemeColors } from '@/theme/colors'

type TextEvent = Parameters<NonNullable<SearchBarProps['onChangeText']>>[0]

export function NativeSearchHeader({
  ref,
  placeholder,
  onChange,
  onFocusChange,
  onSubmit,
}: {
  readonly ref: RefObject<SearchBarCommands | null>
  readonly placeholder: string
  readonly onChange: (query: string) => void
  readonly onFocusChange: (focused: boolean) => void
  readonly onSubmit: (query: string) => void
}) {
  const colors = useThemeColors()
  const change = useCallback((event: TextEvent) => onChange(event.nativeEvent.text), [onChange])
  const submit = useCallback((event: TextEvent) => onSubmit(event.nativeEvent.text), [onSubmit])
  const cancel = useCallback(() => onChange(''), [onChange])
  const focus = useCallback(() => onFocusChange(true), [onFocusChange])
  const blur = useCallback(() => onFocusChange(false), [onFocusChange])

  return (
    <>
      <Stack.Screen
        options={{
          title: 'Search',
          headerShown: true,
          headerTransparent: true,
          headerLargeTitleEnabled: true,
          headerLargeTitleShadowVisible: false,
          headerLargeTitleStyle: { color: colors.ink },
        }}
      />
      <Stack.SearchBar
        ref={ref}
        placeholder={placeholder}
        placement='stacked'
        hideWhenScrolling={false}
        obscureBackground={false}
        autoCapitalize='none'
        tintColor={colors.tint}
        onChangeText={change}
        onFocus={focus}
        onBlur={blur}
        onSearchButtonPress={submit}
        onCancelButtonPress={cancel}
      />
    </>
  )
}
