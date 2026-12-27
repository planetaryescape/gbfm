import { useRouter } from 'expo-router'

import { useSession, type Session } from './useSession'

export const useRequireSignIn = () => {
  const session = useSession()
  const router = useRouter()

  return (action: (session: Session) => void) => {
    if (session) action(session)
    else router.push('/sign-in')
  }
}
