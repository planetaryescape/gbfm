import { type ComponentProps, useState } from 'react'
import { View } from 'react-native'

import { TextField } from '@/components/TextField'

import { TextLink } from './TextLink'

type PasswordFieldProps = Omit<ComponentProps<typeof TextField>, 'secureTextEntry' | 'multiline'>

export function PasswordField(props: PasswordFieldProps) {
  const [visible, setVisible] = useState(false)

  return (
    <View>
      <TextField {...props} autoCapitalize='none' autoCorrect={false} secureTextEntry={!visible} />
      <View style={{ alignSelf: 'flex-end' }}>
        <TextLink
          label={visible ? 'Hide' : 'Show'}
          accessibilityLabel={`${visible ? 'Hide' : 'Show'} ${props.label.toLowerCase()}`}
          onPress={() => setVisible((current) => !current)}
        />
      </View>
    </View>
  )
}
