import type { ComponentRef, Ref } from 'react'
import { TextInput, type TextInputProps, View } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'
import { textStyles } from '@/theme/type'

import { AppText } from './AppText'

type TextFieldProps = Omit<TextInputProps, 'style'> & {
  readonly label: string
  readonly error?: string | null | undefined
  readonly ref?: Ref<ComponentRef<typeof TextInput>>
}

export function TextField({ label, error, multiline = false, ref, ...input }: TextFieldProps) {
  const colors = useThemeColors()

  return (
    <View style={{ gap: 6 }}>
      <View
        style={{
          minHeight: 60,
          borderRadius: radii.field,
          backgroundColor: colors.fill,
          paddingHorizontal: 14,
          paddingVertical: 9,
        }}>
        <AppText variant='caption' tone='dim' accessible={false}>
          {label}
        </AppText>
        <TextInput
          {...input}
          ref={ref}
          multiline={multiline}
          accessibilityLabel={label}
          placeholderTextColor={colors.dim}
          selectionColor={colors.tint}
          style={{
            ...textStyles.body,
            color: colors.ink,
            padding: 0,
            minHeight: multiline ? 88 : 24,
            textAlignVertical: multiline ? 'top' : 'center',
          }}
        />
      </View>
      {error ? (
        <AppText variant='supporting' tone='error' accessibilityRole='alert'>
          {error}
        </AppText>
      ) : null}
    </View>
  )
}
