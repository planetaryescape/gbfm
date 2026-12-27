import type { ComponentRef, Ref } from 'react'
import { Text, TextInput } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { segmentText } from '@/tweets/tagText'

export function ComposerInput({
  ref,
  text,
  editable,
  placeholder,
  onChangeText,
  onCursorChange,
}: {
  readonly ref: Ref<ComponentRef<typeof TextInput>>
  readonly text: string
  readonly editable: boolean
  readonly placeholder: string
  readonly onChangeText: (text: string) => void
  readonly onCursorChange: (cursor: number) => void
}) {
  const colors = useThemeColors()

  return (
    <TextInput
      ref={ref}
      accessibilityLabel='Tweet'
      onSelectionChange={({ nativeEvent }) => onCursorChange(nativeEvent.selection.end)}
      autoFocus
      multiline
      scrollEnabled={false}
      editable={editable}
      onChangeText={onChangeText}
      placeholder={placeholder}
      placeholderTextColor={colors.dim}
      selectionColor={colors.tint}
      style={{
        color: colors.ink,
        fontSize: 20,
        lineHeight: 29,
        minHeight: 72,
        padding: 0,
        textAlignVertical: 'top',
      }}>
      {segmentText(text).map((segment) => (
        <Text
          key={segment.offset}
          style={segment.kind === 'text' ? undefined : { color: colors.tint }}>
          {segment.value}
        </Text>
      ))}
    </TextInput>
  )
}
