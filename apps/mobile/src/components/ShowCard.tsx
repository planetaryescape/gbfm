import MaskedView from '@react-native-masked-view/masked-view'
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native'

import { artworkFor, ArtworkSource } from '@/music/artwork'
import { colourPair } from '@/music/palette'
import { radii } from '@/theme/shape'

import { CachedImage } from './CachedImage'

export type ShowIdentity = {
  readonly slug: string
  readonly title: string
  readonly thumbnailUrl: string | null
  readonly draft?: boolean | undefined
}

function Letters({
  title,
  color,
  lines,
  fontSize,
}: {
  readonly title: string
  readonly color: string
  readonly lines: number
  readonly fontSize: number
}) {
  return (
    <Text
      allowFontScaling={false}
      adjustsFontSizeToFit
      minimumFontScale={0.3}
      numberOfLines={lines}
      style={{
        color,
        fontSize,
        lineHeight: Math.round(fontSize * 1.1),
        fontWeight: '800',
        letterSpacing: fontSize * -0.045,
      }}>
      {title}
    </Text>
  )
}

export function ShowLettering({
  show,
  lines = 1,
  fontSize = 56,
}: {
  readonly show: ShowIdentity
  readonly lines?: number
  readonly fontSize?: number
}) {
  const { pale } = colourPair(show.slug)
  const artwork = artworkFor(show)
  const letters = <Letters title={show.title} color={pale} lines={lines} fontSize={fontSize} />

  if (Platform.OS === 'web' || !ArtworkSource.$is('Remote')(artwork)) return letters

  return (
    <MaskedView maskElement={letters}>
      <View style={{ height: Math.round(fontSize * 1.1) * lines, backgroundColor: pale }}>
        <CachedImage
          uri={artwork.uri}
          targetWidth={720}
          resizeMode='cover'
          style={StyleSheet.absoluteFill}
        />
        <View style={[StyleSheet.absoluteFill, { backgroundColor: 'rgba(255, 255, 255, 0.35)' }]} />
      </View>
    </MaskedView>
  )
}

export function ShowCard({
  show,
  onPress,
}: {
  readonly show: ShowIdentity
  readonly onPress: () => void
}) {
  return (
    <Pressable
      accessibilityRole='button'
      accessibilityLabel={show.draft ? `${show.title}, unpublished draft` : show.title}
      onPress={onPress}
      style={({ pressed }) => ({
        height: 96,
        justifyContent: 'center',
        paddingHorizontal: 20,
        borderRadius: radii.card,
        backgroundColor: colourPair(show.slug).deep,
        opacity: pressed ? 0.85 : 1,
      })}>
      <ShowLettering show={show} />
    </Pressable>
  )
}
