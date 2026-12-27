import { PlaceholderScreen } from '@/components/PlaceholderScreen'

export function TagScreen({ tag }: { readonly tag: string }) {
  return <PlaceholderScreen title='Tag' detail={tag} />
}
