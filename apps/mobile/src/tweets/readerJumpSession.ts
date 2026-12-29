export const readerJumpSession = (current: string | null, sessionToken: string | null) => {
  let active = false
  let pending: AbortController | null = null

  return {
    focus: () => {
      active = true

      return () => {
        active = false
        pending?.abort()
        pending = null
      }
    },
    start: (kind: 'random' | 'reset') => {
      if (!active || pending || (kind === 'random' && !current)) return null
      const controller = new AbortController()
      pending = controller

      return { current, sessionToken, controller }
    },
    accepts: (controller: AbortController) =>
      active && pending === controller && !controller.signal.aborted,
    finish: (controller: AbortController) => {
      if (!active || pending !== controller) return false
      pending = null

      return true
    },
  }
}
