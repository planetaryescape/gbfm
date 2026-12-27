import type { ComponentProps } from 'react'

import { TextField } from '@/components/TextField'

export function EmailField(props: Omit<ComponentProps<typeof TextField>, 'label'>) {
  return (
    <TextField
      autoComplete='email'
      textContentType='username'
      placeholder='you@example.com'
      {...props}
      label='Email'
      autoCapitalize='none'
      autoCorrect={false}
      keyboardType='email-address'
    />
  )
}
