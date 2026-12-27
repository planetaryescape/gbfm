import { useState } from 'react'
import { View } from 'react-native'

import { AppText } from '@/components/AppText'
import { CachedImage } from '@/components/CachedImage'
import { useThemeColors } from '@/theme/colors'
import { radii } from '@/theme/shape'
import { tweetLinkUrl, type TweetInline } from '@/tweets/tweetContent'

import { SwipeExclusion } from './SwipeExclusion'
import { TweetLink } from './TweetLink'

export function TweetImage({
  src,
  alt,
  link = null,
}: {
  readonly src: string
  readonly alt: string
  readonly link?: Pick<Extract<TweetInline, { readonly _tag: 'Link' }>, 'href' | 'title'> | null
}) {
  const colors = useThemeColors()
  const [failed, setFailed] = useState(false)
  const [aspectRatio, setAspectRatio] = useState(1.5)
  const uri = tweetLinkUrl(src)

  return (
    <SwipeExclusion disabled={!link}>
      <View style={{ gap: 8, alignItems: 'flex-start' }}>
        {failed || !uri || !uri.startsWith('http') ? (
          <AppText variant='supporting' tone='dim'>
            {alt || 'Image unavailable'}
          </AppText>
        ) : (
          <CachedImage
            uri={uri}
            targetWidth={720}
            accessibilityLabel={alt || 'Tweet image'}
            onError={() => setFailed(true)}
            onLoad={({ nativeEvent }) => {
              if (nativeEvent.source.width > 0 && nativeEvent.source.height > 0)
                setAspectRatio(nativeEvent.source.width / nativeEvent.source.height)
            }}
            resizeMode='contain'
            style={{
              width: '100%',
              aspectRatio,
              maxHeight: 420,
              backgroundColor: colors.fill,
              borderRadius: radii.surface,
            }}
          />
        )}
        <TweetLink href={src} label='Open image' />
        {link ? <TweetLink href={link.href} label='Open link' /> : null}
      </View>
    </SwipeExclusion>
  )
}

export function TweetExternalCard({
  title,
  provider,
  href,
}: {
  readonly title: string
  readonly provider: string
  readonly href: string
}) {
  const colors = useThemeColors()

  return (
    <View
      style={{
        gap: 10,
        padding: 14,
        alignItems: 'flex-start',
        borderRadius: radii.surface,
        backgroundColor: colors.fill,
      }}>
      <AppText variant='headline'>{title}</AppText>
      <TweetLink href={href} label={`Open ${provider}`} />
    </View>
  )
}
