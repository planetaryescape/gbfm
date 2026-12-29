import type { ReactNode } from 'react'
import { View } from 'react-native'

import { AppText } from './AppText'
import { Button } from './Button'

export function EmptyState({
  title,
  detail,
  children,
}: {
  readonly title: string
  readonly detail?: string
  readonly children?: ReactNode
}) {
  return (
    <View style={{ gap: 8, paddingVertical: 32, alignItems: 'flex-start' }}>
      <AppText variant='section'>{title}</AppText>
      {detail ? <AppText tone='dim'>{detail}</AppText> : null}
      {children ? <View style={{ paddingTop: 8 }}>{children}</View> : null}
    </View>
  )
}

export function ErrorState({
  title = 'This did not load',
  detail = 'Check your connection and try again.',
  onRetry,
}: {
  readonly title?: string
  readonly detail?: string
  readonly onRetry: () => void
}) {
  return (
    <View accessibilityRole='alert'>
      <EmptyState title={title} detail={detail}>
        <Button label='Try again' variant='primary' onPress={onRetry} />
      </EmptyState>
    </View>
  )
}
