import { useNetworkState } from 'expo-network'

export const useIsOffline = (): boolean => {
  const { isConnected, isInternetReachable } = useNetworkState()

  return isConnected === false || isInternetReachable === false
}
