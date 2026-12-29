import { useRouter } from 'expo-router'
import { Pressable } from 'react-native'

import { routes } from '@/navigation/routes'
import { useAuthStore } from '@/store/auth'
import { controlHeight } from '@/theme/shape'

import { Avatar } from './Avatar'
import { GlassPill } from './GlassButton'

export function AccountButton() {
  const user = useAuthStore((session) => session.user)
  const router = useRouter()
  const open = () => router.push(routes.account)

  if (!user) return <GlassPill label='Sign in' onPress={() => router.push(routes.signIn)} />

  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel='Account'
      onPress={open}
      style={{
        width: controlHeight,
        height: controlHeight,
        alignItems: 'flex-end',
        justifyContent: 'center',
      }}>
      <Avatar name={user.name} uri={user.avatarUrl} />
    </Pressable>
  )
}
