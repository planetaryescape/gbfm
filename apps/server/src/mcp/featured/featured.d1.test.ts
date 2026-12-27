import { OAuthClientId, type McpScope } from '@gbfm/core/editorial-mcp'
import { UserId } from '@gbfm/core/identity'
import { eq } from 'drizzle-orm'
import { Effect, Layer, Schema } from 'effect'
import { expect, test } from 'vitest'

import { audioTable } from '@/db/audio.schema'
import { user } from '@/db/auth.schema'
import { featuredMixTable } from '@/db/featured-mix.schema'
import { Database } from '@/db/layer'
import { EditorialMcpSettings } from '@/mcp/model'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'

import { McpActor } from '../authorization'
import { EditorialMcpConfig } from '../editorial'
import { FeaturedMcpService, FeaturedMcpServiceLayer } from './service'

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()

  const endpoint = Schema.decodeUnknownSync(EditorialMcpSettings)({
    readScope: 'posts:read',
    environment: 'local',
    resourceUrl: fixture.config.mcp.resourceUrl,
    frontendUrl: fixture.config.urls.frontend,
  })

  const base = Layer.mergeAll(
    Layer.succeed(Database, fixture.db),
    Layer.succeed(EditorialMcpConfig, endpoint),
  )

  const layer = FeaturedMcpServiceLayer.pipe(Layer.provide(base))

  const principal = (userId: string, scopes: ReadonlyArray<McpScope>) => ({
    userId: Schema.decodeUnknownSync(UserId)(userId),
    clientId: Schema.decodeUnknownSync(OAuthClientId)('featured-test-client'),
    scopes,
  })

  const run = <A, E>(
    effect: Effect.Effect<A, E, FeaturedMcpService>,
    actor: ReturnType<typeof principal>,
  ) => Effect.runPromise(withTestLayer(effect.pipe(Effect.provideService(McpActor, actor)), layer))

  const result = <A, E>(
    effect: Effect.Effect<A, E, FeaturedMcpService>,
    actor: ReturnType<typeof principal>,
  ) =>
    Effect.runPromise(
      withTestLayer(Effect.result(effect).pipe(Effect.provideService(McpActor, actor)), layer),
    )

  await fixture.db.insert(audioTable).values([
    {
      id: 'mix-a',
      slug: 'mix-a',
      title: 'Mix A',
      type: 'mix',
      url: 'https://private.test/SECRET_URL_A',
      content: 'SECRET_CONTENT_A',
      draft: false,
      createdAt: new Date('2026-01-01T00:00:00Z'),
    },
    {
      id: 'mix-b',
      slug: 'mix-b',
      title: 'Mix B',
      type: 'mix',
      url: 'https://private.test/SECRET_URL_B',
      content: 'SECRET_CONTENT_B',
      draft: false,
      createdAt: new Date('2026-01-02T00:00:00Z'),
    },
    {
      id: 'draft-mix',
      slug: 'draft-mix',
      title: 'Draft Mix',
      type: 'mix',
      url: 'https://private.test/SECRET_URL_DRAFT',
      content: 'SECRET_CONTENT_DRAFT',
      draft: true,
    },
    {
      id: 'track-a',
      slug: 'track-a',
      title: 'Track A',
      type: 'track',
      url: 'https://private.test/SECRET_URL_TRACK',
      content: 'SECRET_CONTENT_TRACK',
      draft: false,
    },
  ])

  return { fixture, principal, run, result }
}

test('requires admin role plus feature scopes and rechecks live account state', async () => {
  const { fixture, principal, run, result } = await setup()
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  const adminRead = principal('owner', ['featured:read'])

  expect(
    await result(
      Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
      principal('other', ['featured:read']),
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(
    await result(
      Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix({ mixId: 'mix-a' })),
      principal('other', ['featured:write']),
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(
    await result(
      Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
      principal('owner', ['featured:write']),
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(
    await result(
      Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix({ mixId: 'mix-a' })),
      adminRead,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(await fixture.db.select().from(featuredMixTable)).toEqual([])

  const settings = await run(
    Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
    adminRead,
  )

  expect(settings.mixId).toBeNull()
  expect(settings.unavailableTitle).toBeNull()
  expect(settings.mixes.map((mix) => mix.id).toSorted()).toEqual(['mix-a', 'mix-b'])
  expect(JSON.stringify(settings)).not.toMatch(/SECRET|SECRET_URL|SECRET_CONTENT/)

  await fixture.db.update(user).set({ role: 'creator' }).where(eq(user.id, 'owner'))
  expect(
    await result(
      Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
      adminRead,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  await fixture.db.update(user).set({ role: 'admin', banned: true }).where(eq(user.id, 'owner'))
  expect(
    await result(
      Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
      adminRead,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
})

test('sets and reads desired-state selection while rejecting unpublished or non-mix choices', async () => {
  const { fixture, principal, run, result } = await setup()
  await fixture.db.update(user).set({ role: 'admin' }).where(eq(user.id, 'owner'))
  const admin = principal('owner', ['featured:read', 'featured:write'])

  expect(
    await run(
      Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix({ mixId: 'mix-a' })),
      admin,
    ),
  ).toEqual({
    endpoint: expect.objectContaining({ environment: 'local' }),
    mixId: 'mix-a',
  })
  expect(await fixture.db.select().from(featuredMixTable)).toEqual([{ slot: 1, audioId: 'mix-a' }])

  const readBack = await run(
    Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
    admin,
  )

  expect(readBack.mixId).toBe('mix-a')
  expect(readBack.unavailableTitle).toBeNull()
  expect(
    await run(
      Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix({ mixId: 'mix-a' })),
      admin,
    ),
  ).toMatchObject({ mixId: 'mix-a' })
  expect(await fixture.db.select().from(featuredMixTable)).toEqual([{ slot: 1, audioId: 'mix-a' }])

  for (const mixId of ['draft-mix', 'track-a', 'missing-mix', '']) {
    expect(
      await result(
        Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix({ mixId })),
        admin,
      ),
    ).toHaveProperty('failure.code', 'invalid_input')
  }

  const extra = { mixId: 'mix-b', unexpected: true }
  expect(
    await result(
      Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix(extra)),
      admin,
    ),
  ).toHaveProperty('failure.code', 'invalid_input')
  expect(await fixture.db.select().from(featuredMixTable)).toEqual([{ slot: 1, audioId: 'mix-a' }])

  expect(
    await run(
      Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix({ mixId: 'mix-b' })),
      admin,
    ),
  ).toMatchObject({ mixId: 'mix-b' })
  await fixture.db.update(audioTable).set({ draft: true }).where(eq(audioTable.id, 'mix-b'))

  const unavailableSelection = await run(
    Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
    admin,
  )

  expect(unavailableSelection.mixId).toBe('mix-b')
  expect(unavailableSelection.unavailableTitle).toBe('Mix B')
  expect(unavailableSelection.mixes.map((mix) => mix.id)).toEqual(['mix-a'])

  expect(
    await run(
      Effect.flatMap(FeaturedMcpService, (service) => service.setFeaturedMix({ mixId: null })),
      admin,
    ),
  ).toMatchObject({ mixId: null })
  expect(await fixture.db.select().from(featuredMixTable)).toEqual([])

  const cleared = await run(
    Effect.flatMap(FeaturedMcpService, (service) => service.getFeaturedMix()),
    admin,
  )

  expect(cleared).toMatchObject({ mixId: null, unavailableTitle: null })
})
