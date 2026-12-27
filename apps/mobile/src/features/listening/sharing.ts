import { Platform, Share } from 'react-native'

const share = (title: string, path: string) => {
  const url = `https://goosebumps.fm${path}`

  void Share.share(Platform.OS === 'ios' ? { url } : { title, message: `${title}\n${url}` }, {
    dialogTitle: title,
  }).catch(() => undefined)
}

type Shared = { readonly title: string; readonly slug: string }

export const shareMix = ({ title, slug }: Shared) =>
  share(title, `/mixes/${encodeURIComponent(slug)}`)

export const shareShow = ({ title, slug }: Shared) =>
  share(title, `/shows/${encodeURIComponent(slug)}`)
