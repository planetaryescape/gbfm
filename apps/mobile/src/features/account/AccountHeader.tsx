import { useRouter } from 'expo-router'
import { View } from 'react-native'

import type { SessionUser } from '@/api/auth'
import { AppText } from '@/components/AppText'
import { Avatar } from '@/components/Avatar'
import { Button } from '@/components/Button'
import { routes } from '@/navigation/routes'

import { TextLink } from './TextLink'

export function AccountHeader({ user }: { readonly user: SessionUser }) {
  const router = useRouter()

  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Avatar name={user.name} uri={user.avatarUrl} size={56} />
      <View style={{ flex: 1 }}>
        <AppText variant='section'>{user.name}</AppText>
        {user.username ? (
          <AppText variant='supporting' tone='dim'>{`@${user.username}`}</AppText>
        ) : null}
      </View>
      <TextLink
        label='Edit'
        accessibilityLabel='Edit profile'
        onPress={() => router.push(routes.editProfile)}
      />
    </View>
  )
}

export function SignedOutHeader() {
  const router = useRouter()

  return (
    <View style={{ gap: 12 }}>
      <View style={{ gap: 4 }}>
        <AppText variant='title'>Your account</AppText>
        <AppText tone='dim'>
          Sign in to save mixes, follow shows and reply to tweets. Listening never needs an account.
        </AppText>
      </View>
      <Button label='Sign in' variant='primary' onPress={() => router.push(routes.signIn)} />
      <Button label='Create an account' onPress={() => router.push(routes.createAccount)} />
    </View>
  )
}
