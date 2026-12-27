const linkIn = /https?:\/\/\S+/i

const bareLink = /^[\w-]+(?:\.[\w-]+)+\/\S*$/

const isPublicUrl = (link: string) => {
  try {
    const { hostname, username, password } = new URL(link)

    return hostname.includes('.') && !username && !password
  } catch {
    return false
  }
}

/** Reads the link from pasted text, which may be a share message or have no scheme. */
export const musicLinkFrom = (text: string): string | null => {
  const trimmed = text.trim()
  const link = linkIn.exec(trimmed)?.[0] ?? (bareLink.test(trimmed) ? `https://${trimmed}` : null)

  return link && isPublicUrl(link) ? link : null
}
