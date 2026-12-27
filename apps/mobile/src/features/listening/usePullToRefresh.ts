import { useState } from 'react'

export const usePullToRefresh = (waiting: boolean, refresh: () => void) => {
  const [pulled, setPulled] = useState(false)

  return {
    refreshing: pulled && waiting,
    onRefresh: () => {
      setPulled(true)
      refresh()
    },
  }
}
