import { launchImageLibraryAsync } from 'expo-image-picker'
import { Alert, Image, View } from 'react-native'

import { Avatar } from '@/components/Avatar'
import { radii } from '@/theme/shape'

import { TextLink } from './TextLink'

const PHOTO_SIZE = 96

export function ProfilePhoto({
  name,
  saved,
  picked,
  onPick,
}: {
  readonly name: string
  readonly saved: string | null
  readonly picked: string | null
  readonly onPick: (uri: string) => void
}) {
  const pick = async () => {
    try {
      const result = await launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.7,
      })

      const uri = result.assets?.[0]?.uri

      if (uri) onPick(uri)
    } catch {
      Alert.alert('Could not open your photos', 'Please try again.')
    }
  }

  return (
    <View style={{ alignItems: 'center' }}>
      {picked ? (
        <Image
          source={{ uri: picked }}
          style={{ width: PHOTO_SIZE, height: PHOTO_SIZE, borderRadius: radii.round }}
        />
      ) : (
        <Avatar name={name} uri={saved} size={PHOTO_SIZE} />
      )}
      <TextLink label='Change photo' onPress={() => void pick()} />
    </View>
  )
}
