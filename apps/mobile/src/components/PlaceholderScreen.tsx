import { AppText } from './AppText'
import { ScrollScreen } from './ScrollScreen'

export function PlaceholderScreen({
  title,
  detail,
}: {
  readonly title: string
  readonly detail?: string
}) {
  return (
    <ScrollScreen hasHeader={false}>
      <AppText variant='largeTitle'>{title}</AppText>
      {detail ? <AppText tone='dim'>{detail}</AppText> : null}
    </ScrollScreen>
  )
}
