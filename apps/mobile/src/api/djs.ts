import { PublicProfileResponse } from '@gbfm/api/profile'
import { Effect, Schema } from 'effect'

import { publicApi } from '@/api/client'

const { name, username, image, bio, socialLinks, content } = PublicProfileResponse.fields

export const Dj = Schema.Struct({
  name,
  username,
  image,
  bio,
  socialLinks,
  mixes: content.fields.mixes,
})

export type Dj = typeof Dj.Type

export const djFromProfile = (profile: PublicProfileResponse): Dj => ({
  name: profile.name,
  username: profile.username,
  image: profile.image,
  bio: profile.bio,
  socialLinks: profile.socialLinks
    .filter((link) => /^https?:\/\//i.test(link.url))
    .toSorted((a, b) => a.position - b.position),
  mixes: profile.content.mixes.filter((mix) => mix.type === 'mix' && mix.draft !== true),
})

export const getDjs = publicApi.user.pipe(
  Effect.flatMap((user) => user.listDjs()),
  Effect.map((djs) => djs.filter((dj) => dj.mixCount > 0)),
)

export const getDj = Effect.fn('Djs.get')((username: string) =>
  publicApi.profile.pipe(
    Effect.flatMap((profile) => profile.getPublicProfile({ params: { username } })),
    Effect.map(djFromProfile),
    Effect.catchTag('NotFound', () => Effect.succeed(null)),
  ),
)
