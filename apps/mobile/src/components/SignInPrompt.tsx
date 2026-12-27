import { useRouter } from 'expo-router'

import { routes } from '@/navigation/routes'

import { Button } from './Button'
import { EmptyState } from './MessageState'

export function SignInPrompt({
  title,
  detail,
}: {
  readonly title: string
  readonly detail: string
}) {
  const router = useRouter()

  return (
    <EmptyState title={title} detail={detail}>
      <Button label='Sign in' variant='primary' onPress={() => router.push(routes.signIn)} />
    </EmptyState>
  )
}
