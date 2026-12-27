import { View } from 'react-native'

import type { MusicDetails } from '@/api/musicDetails'
import { AppText } from '@/components/AppText'
import { Artwork } from '@/components/Artwork'
import { Button } from '@/components/Button'
import { LoadingBlock } from '@/components/LoadingRows'
import { TextField } from '@/components/TextField'

const artworkSize = 72

export function MusicDetailsLoading() {
  return (
    <View
      accessible
      accessibilityRole='progressbar'
      accessibilityLabel='Finding the details'
      style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <LoadingBlock width={artworkSize} height={artworkSize} radius={10} />
      <View style={{ flex: 1, gap: 8 }}>
        <LoadingBlock width='60%' height={16} />
        <LoadingBlock width='36%' height={12} />
      </View>
    </View>
  )
}

export function MusicDetailsCard({
  link,
  details,
  onEdit,
}: {
  readonly link: string
  readonly details: MusicDetails
  readonly onEdit: () => void
}) {
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 14 }}>
      <Artwork slug={link} thumbnailUrl={details.artworkUrl} size={artworkSize} />
      <View style={{ flex: 1 }}>
        <AppText variant='section'>{details.title}</AppText>
        <AppText tone='dim'>{details.artist}</AppText>
      </View>
      <Button
        label='Edit'
        accessibilityLabel='Edit title and artist'
        variant='quiet'
        onPress={onEdit}
      />
    </View>
  )
}

export function MusicDetailsInputs({
  details,
  onChange,
}: {
  readonly details: MusicDetails
  readonly onChange: (details: MusicDetails) => void
}) {
  return (
    <>
      <TextField
        label='Title'
        value={details.title}
        maxLength={500}
        onChangeText={(title) => onChange({ ...details, title })}
      />
      <TextField
        label='Artist'
        value={details.artist}
        maxLength={500}
        onChangeText={(artist) => onChange({ ...details, artist })}
      />
    </>
  )
}
