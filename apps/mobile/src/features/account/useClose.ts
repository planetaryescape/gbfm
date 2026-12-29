import { type Href, useRouter } from 'expo-router'

import { routes } from '@/navigation/routes'

export const useClose = (fallback: Href = routes.home) => {
  const router = useRouter()

  return () => (router.canGoBack() ? router.back() : router.replace(fallback))
}
