import { Effect, Redacted } from 'effect'

import { AppleMusicAlbumProvider } from '../services/apple-music-album.provider'

export default {
  async fetch(_request: Request, env: { APPLE_MUSIC_PRIVATE_KEY: string }) {
    const result = await Effect.runPromise(
      Effect.result(
        new AppleMusicAlbumProvider({
          teamId: 'AAAAAAAAAA',
          keyId: 'BBBBBBBBBB',
          privateKey: Redacted.make(env.APPLE_MUSIC_PRIVATE_KEY),
        }).fetchLinks({
          url: 'https://music.apple.com/us/album/1/77742591',
          entityType: 'album',
        }),
      ),
    )

    return Response.json(result)
  },
}
