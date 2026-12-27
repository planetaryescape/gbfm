import { useRouter } from 'expo-router'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { Button } from '@/components/Button'
import { LargeTitleHeader } from '@/components/LargeTitleHeader'
import { ScrollScreen } from '@/components/ScrollScreen'
import { routes } from '@/navigation/routes'

export function SignedOutLibrary() {
  const router = useRouter()

  return (
    <ScrollScreen hasHeader={false}>
      <LargeTitleHeader title='Library' />
      <View style={{ paddingTop: 112, gap: 8 }}>
        <AppText variant='title'>Keep the mixes you love</AppText>
        <AppText tone='dim'>
          Save mixes, follow shows, and get reminders for new releases. You can listen without an
          account.
        </AppText>
        <View style={{ paddingTop: 12, gap: 8 }}>
          <Button
            label='Create an account'
            variant='primary'
            onPress={() => router.push(routes.createAccount)}
          />
          <Button label='Sign in' onPress={() => router.push(routes.signIn)} />
        </View>
      </View>
    </ScrollScreen>
  )
}
