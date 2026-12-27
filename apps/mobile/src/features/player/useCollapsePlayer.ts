import { useRouter } from 'expo-router'

import { routes } from '@/navigation/routes'

export const useCollapsePlayer = () => {
  const router = useRouter()

  return () => {
    if (router.canGoBack()) router.back()
    else router.replace(routes.home)
  }
}
