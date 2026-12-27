import { eq, sql } from 'drizzle-orm'
import { Effect, Layer } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { Database, makeDatabaseClient } from '@/db/layer'
import {
  musicAlbumsTable,
  musicEntityLinksTable,
  musicSourceAliasesTable,
  musicSourceIdentitiesTable,
} from '@/db/music-entity.schema'
import { seedMusicLookups } from '@/db/seed-music-lookups'
import { parseMusicSource } from '@/services/canonical-music-identity/music-source'
import { withTestLayer } from '@/test/effect'
import { createMigratedD1Database } from '@/test/migrate-d1'

import { addLinkEffect, deleteLinkEffect, updateLinkStatusEffect } from './link.service'

const fixture = async () => {
  const resource = await createMigratedD1Database()
  const db = makeDatabaseClient(resource.database)
  await seedMusicLookups(db)
  await db.insert(user).values({
    id: 'link-admin',
    name: 'Link admin',
    email: 'link-admin@example.test',
    role: 'admin',
  })
  await db.insert(musicAlbumsTable).values({
    id: 'link-album',
    title: 'Album keeps metadata',
    slug: 'link-album',
  })
  const layer = Layer.succeed(Database, db)

  const run = <A, E>(effect: Effect.Effect<A, E, Database>) =>
    Effect.runPromise(withTestLayer(effect, layer))

  const revision = async () => {
    const [row] = await db
      .select({ revision: musicAlbumsTable.revision, title: musicAlbumsTable.title })
      .from(musicAlbumsTable)
      .where(eq(musicAlbumsTable.id, 'link-album'))

    return row
  }

  return { ...resource, db, run, revision }
}

test('legacy manual link writers advance parent revision without changing metadata', async () => {
  const f = await fixture()

  try {
    const created = await f.run(
      addLinkEffect({
        entityType: 'album',
        entityId: 'link-album',
        platform: 'website',
        url: 'https://example.test/release',
        status: 'rejected',
      }),
    )

    expect(created).toMatchObject({
      entityId: 'link-album',
      platform: 'website',
      status: 'rejected',
    })
    expect(await f.revision()).toEqual({ revision: 1, title: 'Album keeps metadata' })

    const verified = await f.run(
      updateLinkStatusEffect('album', 'link-album', created.id, 'verified', 'link-admin', {
        reviewNote: 'approved',
      }),
    )

    expect(verified).toMatchObject({
      status: 'verified',
      verifiedBy: 'link-admin',
      metadata: { reviewNote: 'approved' },
    })
    expect(await f.revision()).toEqual({ revision: 2, title: 'Album keeps metadata' })

    await f.run(deleteLinkEffect('album', 'link-album', created.id))

    expect(
      await f.db
        .select()
        .from(musicEntityLinksTable)
        .where(eq(musicEntityLinksTable.id, created.id)),
    ).toEqual([])
    expect(await f.revision()).toEqual({ revision: 3, title: 'Album keeps metadata' })
  } finally {
    await f.dispose()
  }
})

test('legacy link writes respect canonical source alias fences without partial writes', async () => {
  const f = await fixture()

  try {
    const source = await Effect.runPromise(
      parseMusicSource('https://example.test/collision', 'album'),
    )

    const now = new Date()

    await f.db.insert(musicSourceIdentitiesTable).values({
      sourceKey: 'different:source',
      platform: 'other',
      sourceEntityType: 'url',
      canonicalUrl: 'https://different.example/source',
      state: 'resolved',
      entityType: 'album',
      entityId: 'other-album',
      resolvedAt: now,
    })
    await f.db.insert(musicSourceAliasesTable).values({
      normalizedUrl: source.normalizedUrl,
      sourceKey: 'different:source',
      firstSeenAt: now,
      lastSeenAt: now,
    })

    const exit = await Effect.runPromiseExit(
      withTestLayer(
        addLinkEffect({
          entityType: 'album',
          entityId: 'link-album',
          platform: 'website',
          url: 'https://example.test/collision',
        }),
        Layer.succeed(Database, f.db),
      ),
    )

    expect(exit._tag).toBe('Failure')
    expect(await f.revision()).toEqual({ revision: 0, title: 'Album keeps metadata' })
    expect(await f.db.select().from(musicEntityLinksTable)).toEqual([])
    expect(
      await f.db.get(
        sql`SELECT COUNT(*) AS count FROM music_entity_links WHERE entityId = 'link-album'`,
      ),
    ).toEqual({ count: 0 })
  } finally {
    await f.dispose()
  }
})
