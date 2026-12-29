import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { GlassRoundButton } from '@/components/GlassButton'
import { controlHeight, spacing } from '@/theme/shape'

export function SheetHeader({ title }: { readonly title: string }) {
  const router = useRouter()

  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
        paddingHorizontal: spacing.page,
        paddingTop: 20,
        paddingBottom: 12,
      }}>
      <GlassRoundButton
        symbol='close'
        label={`Close ${title.toLowerCase()}`}
        onPress={() => router.back()}
      />
      <AppText
        variant='headline'
        accessibilityRole='header'
        style={{ flex: 1, textAlign: 'center', paddingRight: controlHeight + 12 }}>
        {title}
      </AppText>
    </View>
  )
}
