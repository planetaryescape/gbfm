import { Alert, Linking } from 'react-native'

import { musicLinkFrom } from './musicLink'

const showFailure = () => Alert.alert('Could not open this link', 'Please try again.')

export const openMusic = (url: string) => {
  const link = musicLinkFrom(url)

  if (link) void Linking.openURL(link).catch(showFailure)
  else showFailure()
}
