import { Data } from 'effect'

import { isPrivateAudio } from '@/audio/privateAudio'

import { stableHash } from './stableHash'

export type ArtworkSource = Data.TaggedEnum<{
  Remote: { readonly uri: string }
  Texture: { readonly index: number }
}>

export const ArtworkSource = Data.taggedEnum<ArtworkSource>()

export const TEXTURE_COUNT = 14

const SHARED_DEFAULT = /\/(?:gb-default(?:-v\d+)?|og-default)\.\w+(?:[?#]|$)/i

export const isSharedDefaultCover = (uri: string): boolean => SHARED_DEFAULT.test(uri)

const usable = (uri: string | null | undefined): uri is string =>
  Boolean(uri) && !isSharedDefaultCover(uri ?? '') && !isPrivateAudio(uri ?? '')

export const artworkFor = ({
  slug,
  thumbnailUrl,
  showThumbnailUrl,
  draft = false,
}: {
  readonly slug: string
  readonly thumbnailUrl: string | null | undefined
  readonly showThumbnailUrl?: string | null | undefined
  readonly draft?: boolean | undefined
}): ArtworkSource => {
  const uri = draft ? undefined : [thumbnailUrl, showThumbnailUrl].find(usable)

  return uri
    ? ArtworkSource.Remote({ uri })
    : ArtworkSource.Texture({ index: stableHash(slug) % TEXTURE_COUNT })
}
