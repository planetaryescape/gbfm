import { useState } from 'react'
import { Pressable, View } from 'react-native'

import type { TweetMusic } from '@/api/tweets'
import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { Symbol } from '@/components/Symbol'
import { MusicActions } from '@/features/posts/MusicActions'
import { QuietMenu } from '@/features/posts/PostMenu'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'

const COVER_SIZE = 56

export function TweetMusicCard({ music }: { readonly music: TweetMusic }) {
  const colors = useThemeColors()
  const [notice, setNotice] = useState('')
  const { id, title, artistNames, coverImageUrl } = music.entity
  const artists = artistNames?.join(', ')

  return (
    <MusicActions music={music} onNotice={setNotice}>
      {({ play, menu }) => (
        <View style={{ borderRadius: radii.surface, backgroundColor: colors.fill, padding: 10 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center' }}>
            <Pressable
              accessibilityRole='button'
              accessibilityLabel={
                play
                  ? [play.accessibilityLabel, artists].filter(Boolean).join(', ')
                  : [title, artists].filter(Boolean).join(', ')
              }
              accessibilityState={{ disabled: !play || play.busy, busy: play?.busy ?? false }}
              disabled={!play || play.busy}
              onPress={play?.onPress}
              style={({ pressed }) => ({
                flex: 1,
                flexDirection: 'row',
                alignItems: 'center',
                gap: 12,
                opacity: pressed || play?.busy ? 0.6 : 1,
              })}>
              <Artwork slug={id} thumbnailUrl={coverImageUrl} size={COVER_SIZE} />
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
              {play?.plays ? <Symbol name='play' color={colors.ink} /> : null}
            </Pressable>
            <QuietMenu items={menu} label={`More actions for ${title}`} />
          </View>
          {notice ? (
            <AppText
              variant='caption'
              tone='dim'
              accessibilityLiveRegion='polite'
              style={{ paddingTop: 8 }}>
              {notice}
            </AppText>
          ) : null}
        </View>
      )}
    </MusicActions>
  )
}
