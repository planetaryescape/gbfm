import { PlaceholderScreen } from '@/components/PlaceholderScreen'

export function PileEntryScreen({ id }: { readonly id: string }) {
  return <PlaceholderScreen title='Pile entry' detail={id} />
}
