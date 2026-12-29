type ListenState = {
  readonly isCurrent: boolean
  readonly isPlaying: boolean
  readonly isLoading: boolean
  readonly position: number
}

const RESUMES_AFTER_SECONDS = 1

export const listenLabel = ({ isCurrent, isPlaying, isLoading, position }: ListenState) => {
  if (isCurrent && isPlaying && !isLoading) return 'Pause'

  return position > RESUMES_AFTER_SECONDS ? 'Resume' : 'Listen'
}
