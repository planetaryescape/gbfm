import { Effect } from 'effect'

import { AppleMusicAlbumProvider } from '../services/apple-music-album.provider'

export default {
  async fetch() {
    const result = await Effect.runPromise(
      Effect.result(
        new AppleMusicAlbumProvider().fetchLinks({
          url: 'https://music.apple.com/us/album/1/77742591',
          entityType: 'album',
        }),
      ),
    )

    return Response.json(result)
  },
}
