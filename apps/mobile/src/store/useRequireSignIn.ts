import { useRouter } from 'expo-router'

import { signInFor, type LoginIntent } from '@/navigation/loginIntent'

import { useSession, type Session } from './useSession'

export const useRequireSignIn = () => {
  const session = useSession()
  const router = useRouter()

  return (action: (session: Session) => void, intent: LoginIntent) => {
    if (session) action(session)
    else router.push(signInFor(intent))
  }
}
