import { Button } from '@/components/Button'

export function ComposerButton({
  label,
  onPress,
  disabled = false,
  primary = false,
  destructive = false,
}: {
  readonly label: string
  readonly onPress: () => void
  readonly disabled?: boolean
  readonly primary?: boolean
  readonly destructive?: boolean
}) {
  return (
    <Button
      label={label}
      disabled={disabled}
      onPress={onPress}
      variant={destructive ? 'destructive' : primary ? 'primary' : 'secondary'}
    />
  )
}
