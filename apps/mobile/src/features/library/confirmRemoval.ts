import { Alert } from 'react-native'

export const confirmRemoval = (input: {
  readonly title: string
  readonly detail: string
  readonly action: string
  readonly onConfirm: () => void
}) =>
  Alert.alert(input.title, input.detail, [
    { text: 'Cancel', style: 'cancel' },
    { text: input.action, style: 'destructive', onPress: input.onConfirm },
  ])
