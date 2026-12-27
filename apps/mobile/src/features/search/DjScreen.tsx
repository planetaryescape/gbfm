import { PlaceholderScreen } from '@/components/PlaceholderScreen'

export function DjScreen({ username }: { readonly username: string }) {
  return <PlaceholderScreen title='DJ' detail={username} />
}
