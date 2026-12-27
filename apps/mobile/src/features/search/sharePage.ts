import { Alert, Platform, Share } from 'react-native'

export const sharePage = (path: string) => {
  const url = `https://goosebumps.fm${path}`

  void Share.share(Platform.OS === 'ios' ? { url } : { message: url }).catch(() =>
    Alert.alert('Could not share this page', 'Please try again.'),
  )
}
