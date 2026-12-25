import * as Cloudflare from '@alchemy.run/cloudflare'
import { retain } from 'alchemy/RemovalPolicy'
import * as Effect from 'effect/Effect'

import { databaseProps } from './database'
import { productionStorage, useProductionStorage } from './dev-storage'
import type { StageConfig } from './stage'

export const storage = (config: StageConfig) =>
  Effect.gen(function* () {
    if (useProductionStorage(process.env.GBFM_DEV_REMOTE, config.isLocalDev)) {
      const store = productionStorage()
      const reminders = yield* Cloudflare.Queues.Queue('Reminders')
      const playlistEnrichment = yield* Cloudflare.Queues.Queue('PlaylistEnrichment')

      const playlistEnrichmentFailures = yield* Cloudflare.Queues.Queue(
        'PlaylistEnrichmentFailures',
      )

      return {
        ...store,
        imageVariants: undefined,
        reminders,
        playlistEnrichment,
        playlistEnrichmentFailures,
      }
    }

    const db = yield* Cloudflare.D1.Database(
      'Database',
      databaseProps(config, process.env.GBFM_DEV_DATABASE_CLONE),
    ).pipe(retain())

    // The browser PUTs image and audio bytes straight to the bucket with a
    // presigned URL, so the bucket itself has to allow the cross-origin PUT.
    // Ported from the S3 bucket's CORS block; without it every upload fails
    // the preflight.
    const userContent = yield* Cloudflare.R2.Bucket('UserContent', {
      cors: [
        {
          id: 'browser-presigned-uploads',
          allowedOrigins: config.isProduction
            ? ['https://www.goosebumps.fm', 'https://goosebumps.fm', 'https://gbfm.local.pxp.sh']
            : ['*'],
          allowedMethods: ['PUT'],
          allowedHeaders: ['*'],
          exposeHeaders: ['ETag'],
          maxAgeSeconds: 3600,
        },
      ],
    })

    const mixes = yield* Cloudflare.R2.Bucket('Mixes')
    const imageVariants = yield* Cloudflare.R2.Bucket('ImageVariants')
    const socialCards = yield* Cloudflare.R2.Bucket('SocialCards')
    const sitemap = yield* Cloudflare.KV.Namespace('Sitemap')
    const reminders = yield* Cloudflare.Queues.Queue('Reminders')
    const playlistEnrichment = yield* Cloudflare.Queues.Queue('PlaylistEnrichment')
    const playlistEnrichmentFailures = yield* Cloudflare.Queues.Queue('PlaylistEnrichmentFailures')

    return {
      db,
      userContent,
      mixes,
      imageVariants,
      socialCards,
      sitemap,
      reminders,
      playlistEnrichment,
      playlistEnrichmentFailures,
    }
  })

export type Storage = Effect.Success<ReturnType<typeof storage>>
