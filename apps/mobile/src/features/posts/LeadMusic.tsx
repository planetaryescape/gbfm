import { View } from 'react-native'

import type { TweetMusic } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { Button } from '@/components/Button'
import { SwipeExclusion } from '@/components/Tweets/SwipeExclusion'
import { radii } from '@/theme/shape'

import type { MusicPlay } from './MusicActions'

export function LeadMusic({
  music,
  play,
}: {
  readonly music: TweetMusic
  readonly play: MusicPlay | null
}) {
  const { id, title, artistNames, coverImageUrl } = music.entity
  const artists = artistNames?.join(', ')

  return (
    <View style={{ gap: 10 }}>
      <View
        style={{
          aspectRatio: 1,
          justifyContent: 'center',
          overflow: 'hidden',
          borderRadius: radii.artwork,
        }}>
        <Artwork
          slug={id}
          thumbnailUrl={coverImageUrl}
          radius={0}
          accessibilityLabel={`${title} cover`}
        />
      </View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
        <View style={{ flex: 1, gap: 1 }}>
          <AppText variant='headline' numberOfLines={2}>
            {title}
          </AppText>
          {artists ? (
            <AppText variant='supporting' tone='dim' numberOfLines={2}>
              {artists}
            </AppText>
          ) : null}
        </View>
        {play ? (
          <SwipeExclusion>
            <Button
              label={play.label}
              accessibilityLabel={play.accessibilityLabel}
              disabled={play.busy}
              onPress={play.onPress}
            />
          </SwipeExclusion>
        ) : null}
      </View>
    </View>
  )
}
