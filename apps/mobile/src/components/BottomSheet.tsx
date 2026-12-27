import type { PropsWithChildren } from 'react'
import { Modal, View } from 'react-native'

import { useThemeColors } from '@/theme/colors'
import { spacing } from '@/theme/shape'

import { AppText } from './AppText'
import { Button } from './Button'

export function BottomSheet({
  visible,
  title,
  onClose,
  children,
}: PropsWithChildren<{
  readonly visible: boolean
  readonly title: string
  readonly onClose: () => void
}>) {
  const colors = useThemeColors()

  return (
    <Modal
      visible={visible}
      animationType='slide'
      presentationStyle='pageSheet'
      onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: colors.background }}>
        <View
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 12,
            paddingHorizontal: spacing.page,
            paddingTop: spacing.page,
          }}>
          <AppText variant='section' style={{ flex: 1 }}>
            {title}
          </AppText>
          <Button label='Done' variant='quiet' onPress={onClose} />
        </View>
        <View style={{ flex: 1, padding: spacing.page }}>{children}</View>
      </View>
    </Modal>
  )
}
