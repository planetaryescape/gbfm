import { useMemo, useState } from 'react'
import { Animated, Image, Platform, StyleSheet, View, type ImageProps } from 'react-native'

import { progressiveImageSources } from '@/media/imageUrl'
import { useThemeColors, withAlpha } from '@/theme/colors'

type Props = Omit<ImageProps, 'source'> & {
  readonly uri: string
  readonly targetWidth?: number
}

const makeSource = (uri: string) =>
  Platform.OS === 'ios' ? ({ uri, cache: 'force-cache' } as const) : ({ uri } as const)

function ProgressiveImage({
  previewUri,
  fullUri,
  style,
  resizeMode,
  ...props
}: Omit<ImageProps, 'source'> & {
  readonly previewUri: string
  readonly fullUri: string
}) {
  const colors = useThemeColors()
  const [fullLoaded, setFullLoaded] = useState(false)
  const [opacity] = useState(() => new Animated.Value(0))

  const handleFullLoad = () => {
    setFullLoaded(true)
    Animated.timing(opacity, {
      toValue: 1,
      duration: 180,
      useNativeDriver: true,
    }).start()
  }

  return (
    <View
      style={[
        style,
        {
          overflow: 'hidden',
          backgroundColor: withAlpha(colors.accent, 0.08),
        },
      ]}>
      {!fullLoaded ? (
        <Image
          source={makeSource(previewUri)}
          resizeMode={resizeMode}
          blurRadius={Platform.OS === 'ios' ? 8 : 4}
          style={StyleSheet.absoluteFill}
        />
      ) : null}
      <Animated.Image
        {...props}
        source={makeSource(fullUri)}
        resizeMode={resizeMode}
        onLoad={handleFullLoad}
        style={[StyleSheet.absoluteFill, { opacity }]}
      />
    </View>
  )
}

export function CachedImage({
  uri,
  targetWidth = 640,
  style,
  resizeMode = 'cover',
  ...props
}: Props) {
  const sources = useMemo(() => progressiveImageSources(uri, targetWidth), [uri, targetWidth])

  if (!sources.progressive || !sources.previewUri) {
    return (
      <Image
        {...props}
        style={style}
        resizeMode={resizeMode}
        source={makeSource(sources.fullUri)}
      />
    )
  }

  return (
    <ProgressiveImage
      key={sources.fullUri}
      {...props}
      previewUri={sources.previewUri}
      fullUri={sources.fullUri}
      style={style}
      resizeMode={resizeMode}
    />
  )
}
