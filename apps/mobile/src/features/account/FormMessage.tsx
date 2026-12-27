import { AppText } from '@/components/AppText'

export function FormError({ message }: { readonly message: string | null }) {
  return message ? (
    <AppText variant='supporting' tone='error' accessibilityRole='alert'>
      {message}
    </AppText>
  ) : null
}

export function FormNotice({ message }: { readonly message: string | null }) {
  return message ? (
    <AppText variant='supporting' tone='dim' accessibilityLiveRegion='polite'>
      {message}
    </AppText>
  ) : null
}
