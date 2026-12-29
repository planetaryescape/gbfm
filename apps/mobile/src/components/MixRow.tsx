import { minutesLabel } from '@/music/duration'
import { mixSummary, type SummarisedMix } from '@/music/mixSummary'
import { colourPair } from '@/music/palette'
import { useIsDark } from '@/theme/colors'

import { AppText } from './AppText'
import { ListRow } from './ListRow'

export function MixNumber({ number }: { readonly number: number }) {
  const isDark = useIsDark()
  const pair = colourPair('', number)

  return (
    <AppText
      variant='mixNumber'
      maxFontSizeMultiplier={1.4}
      style={{ color: isDark ? pair.pale : pair.deep }}>
      {number}
    </AppText>
  )
}

export function MixRow({
  mix,
  detail,
  seconds,
  onPress,
}: {
  readonly mix: SummarisedMix
  readonly detail?: string
  readonly seconds?: number
  readonly onPress: () => void
}) {
  const { number, title, artists } = mixSummary(mix)
  const line = detail ?? artists
  const length = seconds ? minutesLabel(seconds) : null

  const trailing =
    number !== null ? (
      <MixNumber number={number} />
    ) : length ? (
      <AppText variant='supporting' tone='dim'>
        {length}
      </AppText>
    ) : null

  return (
    <ListRow
      title={title}
      detail={line}
      trailing={trailing}
      accessibilityLabel={[title, line, number === null ? length : `mix ${number}`]
        .filter(Boolean)
        .join(', ')}
      onPress={onPress}
    />
  )
}
