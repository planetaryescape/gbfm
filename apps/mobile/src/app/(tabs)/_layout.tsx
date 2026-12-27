import { useRouter, useSegments } from 'expo-router'
import { NativeTabs } from 'expo-router/native-tabs'

import { useNowPlaying } from '@/audio/NowPlayingProvider'
import { MiniPlayerBar } from '@/components/NowPlaying/MiniPlayerBar'
import { haptics } from '@/feedback/haptics'
import { useThemeColors } from '@/theme/colors'

export default function TabsLayout() {
  const colors = useThemeColors()
  const { track } = useNowPlaying()
  const router = useRouter()
  const segments = useSegments()
  const onTweetsRoot = segments.at(-1) === '(tweets)'
  const contentStyle = { backgroundColor: colors.background }

  return (
    <NativeTabs
      blurEffect='systemDefault'
      minimizeBehavior='onScrollDown'
      tintColor={colors.tint}
      iconColor={{ default: colors.ink, selected: colors.tint }}
      labelStyle={{ default: { color: colors.ink }, selected: { color: colors.tint } }}>
      {track ? (
        <NativeTabs.BottomAccessory>
          <MiniPlayerBar />
        </NativeTabs.BottomAccessory>
      ) : null}
      <NativeTabs.Trigger name='(home)' contentStyle={contentStyle}>
        <NativeTabs.Trigger.Icon sf={{ default: 'house', selected: 'house.fill' }} md='home' />
        <NativeTabs.Trigger.Label>Home</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger
        name='(tweets)'
        contentStyle={contentStyle}
        listeners={{
          tabPress: () => {
            if (!onTweetsRoot) return
            void haptics.tap()
            router.push('/compose')
          },
        }}>
        <NativeTabs.Trigger.Icon
          sf={{ default: 'bubble', selected: 'square.and.pencil' }}
          md={{ default: 'chat_bubble', selected: 'edit_square' }}
        />
        <NativeTabs.Trigger.Label>Tweets</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name='(library)' contentStyle={contentStyle}>
        <NativeTabs.Trigger.Icon sf='list.bullet' md='list' />
        <NativeTabs.Trigger.Label>Library</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
      <NativeTabs.Trigger name='(search)' role='search' contentStyle={contentStyle}>
        <NativeTabs.Trigger.Icon sf='magnifyingglass' md='search' />
        <NativeTabs.Trigger.Label>Search</NativeTabs.Trigger.Label>
      </NativeTabs.Trigger>
    </NativeTabs>
  )
}
