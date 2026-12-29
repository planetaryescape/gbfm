import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { GlassRoundButton } from '@/components/GlassButton'
import type { MenuItem } from '@/components/OverflowMenu'
import { Symbol } from '@/components/Symbol'
import { PostMenu } from '@/features/posts/PostMenu'
import { haptics } from '@/feedback/haptics'
import { routes } from '@/navigation/routes'
import { useThemeColors } from '@/theme/colors'
import { controlHeight, spacing } from '@/theme/shape'

const emptyMenu: ReadonlyArray<MenuItem> = []

function Title() {
  return (
    <AppText variant='largeTitle' maxFontSizeMultiplier={1.5}>
      Tweets
    </AppText>
  )
}

export function TweetsHeader({
  items = emptyMenu,
  newTweets = false,
}: {
  readonly items?: ReadonlyArray<MenuItem>
  readonly newTweets?: boolean
}) {
  const colors = useThemeColors()
  const router = useRouter()

  return (
    <View
      style={{
        minHeight: controlHeight,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'space-between',
        gap: 12,
        paddingHorizontal: spacing.page,
        paddingVertical: 8,
      }}>
      {items.length > 0 ? (
        <PostMenu
          items={items}
          label={newTweets ? 'Tweets, jump to, new tweets available' : 'Tweets, jump to'}>
          <View
            style={{
              minHeight: controlHeight,
              flexDirection: 'row',
              alignItems: 'center',
              gap: 8,
            }}>
            <Title />
            <View style={{ transform: [{ rotate: '90deg' }] }}>
              <Symbol name='chevron' size={16} color={colors.ink} />
            </View>
          </View>
        </PostMenu>
      ) : (
        <Title />
      )}
      <GlassRoundButton
        symbol='write'
        label='Write a tweet'
        onPress={() => {
          void haptics.tap()
          router.push(routes.compose)
        }}
      />
    </View>
  )
}
