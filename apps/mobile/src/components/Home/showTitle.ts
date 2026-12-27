export type LoadedShowTitle = {
  readonly identity: string
  readonly sessionToken: string
  readonly slug: string
  readonly title: string
  readonly draft: boolean
}

export const showTitleForIdentity = (
  publicTitle: string | undefined,
  slug: string,
  identity: string | null,
  sessionToken: string | null,
  loaded: LoadedShowTitle | null,
) => {
  if (publicTitle) return publicTitle

  if (!loaded || !identity || !sessionToken) return ''

  if (loaded.identity !== identity || loaded.sessionToken !== sessionToken || loaded.slug !== slug)
    return ''

  return loaded.draft ? `${loaded.title} · Draft` : loaded.title
}
