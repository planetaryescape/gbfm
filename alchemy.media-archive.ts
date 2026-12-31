import * as Cloudflare from '@alchemy.run/cloudflare'
import * as Alchemy from 'alchemy'
import { retain } from 'alchemy/RemovalPolicy'
import { Stage } from 'alchemy/Stage'
import { Config, Effect, Schema } from 'effect'

import { archiveBucketName } from './scripts/media-archive/config'

export default Alchemy.Stack(
  'gbfm-media-archive',
  { providers: Cloudflare.providers(), state: Cloudflare.state() },
  Effect.gen(function* () {
    const stage = yield* Stage

    yield* Schema.decodeUnknownEffect(Schema.Literal('prod'))(stage).pipe(
      Effect.mapError((error) => new Config.ConfigError(error)),
    )

    const bucket = yield* Cloudflare.R2.Bucket('MediaArchive', {
      name: archiveBucketName,
      publicAccess: false,
      domains: [],
      cors: [],
      forceDestroy: false,
      lifecycleRules: [
        {
          id: 'abort-incomplete-uploads',
          abortMultipartUploadsTransition: { condition: { type: 'Age', maxAge: 604800 } },
        },
      ],
    }).pipe(retain())

    return { bucketName: bucket.bucketName, accountId: bucket.accountId }
  }),
)
