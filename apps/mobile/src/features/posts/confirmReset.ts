import { Alert } from 'react-native'

export const confirmReset = (onReset: () => void) =>
  Alert.alert(
    'Reset reading history?',
    'Mark every tweet as unread again and start from the latest. This also resets your signed-in reading history on web.',
    [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Reset', style: 'destructive', onPress: onReset },
    ],
  )
