import { View } from 'react-native'

import { LoadingBlock, LoadingRows } from '@/components/LoadingRows'
import { radii } from '@/theme/shape'

export const profileImageSize = 96

export function LoadingProfile() {
  return (
    <View style={{ gap: 12 }}>
      <LoadingBlock width={profileImageSize} height={profileImageSize} radius={radii.round} />
      <LoadingBlock width='60%' height={30} />
      <LoadingRows count={4} />
    </View>
  )
}
