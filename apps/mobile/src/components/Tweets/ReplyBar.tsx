import { Pressable, View } from 'react-native'

import { AppText } from '@/components/AppText'
import { GlassSurface } from '@/components/GlassSurface'
import { radii, spacing } from '@/theme/shape'

export function ReplyBar({ onPress }: { readonly onPress: () => void }) {
  return (
    <View style={{ paddingHorizontal: spacing.page, paddingVertical: 8 }}>
      <Pressable accessibilityRole='button' accessibilityLabel='Write a reply' onPress={onPress}>
        <GlassSurface
          style={{
            minHeight: 48,
            justifyContent: 'center',
            paddingHorizontal: 18,
            paddingVertical: 8,
            borderRadius: radii.round,
          }}>
          <AppText tone='dim'>Write a reply</AppText>
        </GlassSurface>
      </Pressable>
    </View>
  )
}
