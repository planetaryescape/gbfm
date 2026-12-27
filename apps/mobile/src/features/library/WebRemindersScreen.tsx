import { Redirect } from 'expo-router'

import { routes } from '@/navigation/routes'

export function WebRemindersScreen() {
  return <Redirect href={{ pathname: routes.library, params: { tab: 'reminders' } }} />
}
