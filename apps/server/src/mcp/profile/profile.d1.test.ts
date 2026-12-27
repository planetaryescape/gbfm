import { OAuthClientId, type McpScope } from '@gbfm/core/editorial-mcp'
import { UserId } from '@gbfm/core/identity'
import { eq } from 'drizzle-orm'
import { Effect, Layer, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user, userSocialLinks } from '@/db/auth.schema'
import { userEmailPreferencesTable } from '@/db/email.schema'
import { DatabaseLayer } from '@/db/layer'
import { EditorialMcpSettings } from '@/mcp/model'
import { ConfigService } from '@/services/config.service'
import { ObjectStoreClient } from '@/services/storage/object-store-client'
import { UserServiceLayer } from '@/services/user.service'
import { createEditorialOAuthFixture } from '@/test/editorial-oauth'
import { withTestLayer } from '@/test/effect'

import { McpActor } from '../authorization'
import { EditorialMcpConfig } from '../editorial'
import { MyEmailPreferencesResult, MyProfileResult, MySocialLinksResult } from './contracts'
import { ProfileMcpService, ProfileMcpServiceLayer } from './service'

const makeStorage = () => {
  const objects = new Map<string, { bytes: Uint8Array; metadata: Record<string, string> }>()
  const unexpected = () => Promise.reject(new Error('Unexpected storage operation in profile test'))

  const storage: ObjectStoreClient = {
    provider: 'r2',
    putObject: unexpected,
    presignPutObject: unexpected,
    deleteObject: unexpected,
    copyObject: async (_bucket, source, destination) => {
      const sourceObject = objects.get(source)

      if (!sourceObject) throw new Error('Missing source object')

      objects.set(destination, {
        bytes: sourceObject.bytes,
        metadata: { ...sourceObject.metadata },
      })
    },
    headObject: async (_bucket, key) => {
      const object = objects.get(key)

      return object ? { size: object.bytes.length, metadata: object.metadata } : null
    },
    listObjects: unexpected,
    listBuckets: unexpected,
    createMultipartUpload: unexpected,
    presignUploadPart: unexpected,
    completeMultipartUpload: unexpected,
    abortMultipartUpload: unexpected,
    listMultipartParts: unexpected,
  }

  return { storage, objects }
}

const setup = async () => {
  const fixture = await createEditorialOAuthFixture()
  const { storage, objects } = makeStorage()

  const endpoint = Schema.decodeUnknownSync(EditorialMcpSettings)({
    readScope: 'posts:read',
    environment: 'local',
    resourceUrl: fixture.config.mcp.resourceUrl,
    frontendUrl: fixture.config.urls.frontend,
  })

  const base = Layer.mergeAll(
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
    Layer.succeed(EditorialMcpConfig, endpoint),
    Layer.succeed(ObjectStoreClient, storage),
  ).pipe(Layer.provideMerge(DatabaseLayer(fixture.db.$client)))

  const domain = Layer.mergeAll(base, UserServiceLayer.pipe(Layer.provide(base)))

  const layer = ProfileMcpServiceLayer.pipe(Layer.provide(domain))

  const principal = (userId: string, scopes: ReadonlyArray<McpScope>) => ({
    userId: Schema.decodeUnknownSync(UserId)(userId),
    clientId: Schema.decodeUnknownSync(OAuthClientId)('profile-test-client'),
    scopes,
  })

  const run = <A, E>(
    effect: Effect.Effect<A, E, ProfileMcpService>,
    actor: ReturnType<typeof principal>,
  ) => Effect.runPromise(withTestLayer(effect.pipe(Effect.provideService(McpActor, actor)), layer))

  const result = <A, E>(
    effect: Effect.Effect<A, E, ProfileMcpService>,
    actor: ReturnType<typeof principal>,
  ) =>
    Effect.runPromise(
      withTestLayer(Effect.result(effect).pipe(Effect.provideService(McpActor, actor)), layer),
    )

  await fixture.db
    .update(user)
    .set({ username: 'owner-handle', bio: 'Owner bio', image: 'https://cdn.test/avatar.png' })
    .where(eq(user.id, 'owner'))
  await fixture.db.insert(userSocialLinks).values({
    userId: 'owner',
    platform: 'bandcamp',
    url: 'https://bandcamp.test/owner',
    position: 0,
  })
  await fixture.db.insert(userSocialLinks).values({
    userId: 'other',
    platform: 'twitter',
    url: 'https://twitter.test/other',
    position: 0,
  })
  await fixture.db.insert(userEmailPreferencesTable).values({
    userId: 'owner',
    mixReleaseEnabled: true,
    promotionalEnabled: false,
    systemEnabled: true,
    globalUnsubscribe: false,
    unsubscribeToken: 'SECRET_TOKEN_VALUE',
  })

  return { fixture, objects, principal, run, result }
}

type SocialLinkPlatform =
  | 'bandcamp'
  | 'substack'
  | 'soundcloud'
  | 'instagram'
  | 'twitter'
  | 'tiktok'

const link = (platform: SocialLinkPlatform, url: string, position: number) => ({
  platform,
  url,
  position,
})

test('reads only own profile, social links and non-secret preferences with live account checks', async () => {
  const { fixture, principal, run, result } = await setup()
  const ownerRead = principal('owner', ['profile:read'])

  const profile = Schema.decodeUnknownSync(MyProfileResult)(
    await run(
      Effect.flatMap(ProfileMcpService, (service) => service.getMyProfile()),
      ownerRead,
    ),
  )

  expect(profile.profile).toMatchObject({
    id: 'owner',
    email: 'owner@example.com',
    username: 'owner-handle',
    bio: 'Owner bio',
    image: 'https://cdn.test/avatar.png',
    avatarUrl: 'https://cdn.test/avatar.png',
    socialLinks: [{ platform: 'bandcamp', url: 'https://bandcamp.test/owner', position: 0 }],
  })
  expect(JSON.stringify(profile)).not.toMatch(
    /other@example\.com|SECRET_TOKEN_VALUE|unsubscribeToken|role|banned/,
  )

  const links = Schema.decodeUnknownSync(MySocialLinksResult)(
    await run(
      Effect.flatMap(ProfileMcpService, (service) => service.getMySocialLinks()),
      ownerRead,
    ),
  )

  expect(links.socialLinks).toEqual([
    { platform: 'bandcamp', url: 'https://bandcamp.test/owner', position: 0 },
  ])

  const preferences = Schema.decodeUnknownSync(MyEmailPreferencesResult)(
    await run(
      Effect.flatMap(ProfileMcpService, (service) => service.getMyEmailPreferences()),
      ownerRead,
    ),
  )

  expect(preferences.preferences).toMatchObject({
    mixReleaseEnabled: true,
    promotionalEnabled: false,
    systemEnabled: true,
    globalUnsubscribe: false,
  })
  expect(JSON.stringify(preferences)).not.toMatch(
    /SECRET_TOKEN_VALUE|unsubscribeToken|userId|owner@example\.com/,
  )

  const otherProfile = await run(
    Effect.flatMap(ProfileMcpService, (service) => service.getMyProfile()),
    principal('other', ['profile:read']),
  )

  expect(otherProfile.profile.id).toBe('other')
  expect(otherProfile.profile.email).toBe('other@example.com')
  expect(JSON.stringify(otherProfile)).not.toContain('owner@example.com')

  const readerProfile = await run(
    Effect.flatMap(ProfileMcpService, (service) => service.getMyProfile()),
    principal('reader', ['profile:read']),
  )

  expect(readerProfile.profile.id).toBe('reader')

  expect(
    await result(
      Effect.flatMap(ProfileMcpService, (service) => service.getMyProfile()),
      principal('owner', ['profile:write']),
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(
    await result(
      Effect.flatMap(ProfileMcpService, (service) => service.updateMyProfile({ bio: 'forbidden' })),
      principal('owner', ['profile:read']),
    ),
  ).toHaveProperty('failure.code', 'access_denied')

  await fixture.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
  expect(
    await result(
      Effect.flatMap(ProfileMcpService, (service) => service.getMyProfile()),
      ownerRead,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  await fixture.db.update(user).set({ banned: false }).where(eq(user.id, 'owner'))
  await fixture.db.delete(user).where(eq(user.id, 'reader'))
  expect(
    await result(
      Effect.flatMap(ProfileMcpService, (service) => service.getMyProfile()),
      principal('reader', ['profile:read']),
    ),
  ).toHaveProperty('failure.code', 'access_denied')
})

test('updates profile, image ownership, social links and preferences with read-back and desired-state retries', async () => {
  const { fixture, objects, principal, run, result } = await setup()
  const ownerWrite = principal('owner', ['profile:read', 'profile:write'])
  const otherWrite = principal('other', ['profile:read', 'profile:write'])

  const update = { bio: 'Updated bio', username: 'updated-handle' }

  const first = await run(
    Effect.flatMap(ProfileMcpService, (service) => service.updateMyProfile(update)),
    ownerWrite,
  )

  expect(first.profile).toMatchObject({ bio: 'Updated bio', username: 'updated-handle' })
  expect(
    await run(
      Effect.flatMap(ProfileMcpService, (service) => service.updateMyProfile(update)),
      ownerWrite,
    ),
  ).toEqual(first)
  expect(await fixture.db.select().from(user).where(eq(user.id, 'owner'))).toMatchObject([
    { bio: 'Updated bio', username: 'updated-handle' },
  ])

  const privateKey = 'private/owner/avatar.png'
  objects.set(privateKey, {
    bytes: new Uint8Array([1, 2, 3, 4]),
    metadata: {},
  })
  const privateUrl = `${fixture.config.urls.bucketRouter}/user-content/${privateKey}`
  const publicKey = 'public/owner/avatar.png'
  const publicUrl = `${fixture.config.urls.bucketRouter}/user-content/${publicKey}`

  const withImage = await run(
    Effect.flatMap(ProfileMcpService, (service) => service.updateMyProfile({ image: privateUrl })),
    ownerWrite,
  )

  expect(withImage.profile.image).toBe(publicUrl)
  expect(withImage.profile.avatarUrl).toBe(publicUrl)
  expect(objects.get(publicKey)?.bytes).toEqual(new Uint8Array([1, 2, 3, 4]))
  expect(
    await run(
      Effect.flatMap(ProfileMcpService, (service) =>
        service.updateMyProfile({ image: privateUrl }),
      ),
      ownerWrite,
    ),
  ).toEqual(withImage)

  const otherKey = 'private/other/avatar.png'
  objects.set(otherKey, { bytes: new Uint8Array([5, 6]), metadata: {} })
  const otherUrl = `${fixture.config.urls.bucketRouter}/user-content/${otherKey}`
  expect(
    await result(
      Effect.flatMap(ProfileMcpService, (service) => service.updateMyProfile({ image: otherUrl })),
      ownerWrite,
    ),
  ).toHaveProperty('failure.code', 'access_denied')
  expect(await fixture.db.select().from(user).where(eq(user.id, 'owner'))).toMatchObject([
    { image: publicUrl },
  ])

  const otherLinks = await run(
    Effect.flatMap(ProfileMcpService, (service) => service.replaceMySocialLinks({ links: [] })),
    otherWrite,
  )

  expect(otherLinks.socialLinks).toEqual([])

  const linksInput = {
    links: [
      link('tiktok', 'https://tiktok.test/owner', 2),
      link('bandcamp', 'https://bandcamp.test/updated', 1),
    ],
  }

  const replaced = await run(
    Effect.flatMap(ProfileMcpService, (service) => service.replaceMySocialLinks(linksInput)),
    ownerWrite,
  )

  expect(replaced.socialLinks).toEqual([
    link('bandcamp', 'https://bandcamp.test/updated', 1),
    link('tiktok', 'https://tiktok.test/owner', 2),
  ])
  expect(
    await run(
      Effect.flatMap(ProfileMcpService, (service) => service.replaceMySocialLinks(linksInput)),
      ownerWrite,
    ),
  ).toEqual(replaced)
  expect(
    await run(
      Effect.flatMap(ProfileMcpService, (service) => service.getMySocialLinks()),
      principal('other', ['profile:read']),
    ),
  ).toMatchObject({ socialLinks: [] })

  const preferenceInput = { promotionalEnabled: true, globalUnsubscribe: false }

  const preferences = await run(
    Effect.flatMap(ProfileMcpService, (service) =>
      service.updateMyEmailPreferences(preferenceInput),
    ),
    ownerWrite,
  )

  expect(preferences.preferences).toMatchObject(preferenceInput)

  const savedPreferences = await run(
    Effect.flatMap(ProfileMcpService, (service) =>
      service.updateMyEmailPreferences(preferenceInput),
    ),
    ownerWrite,
  )

  expect(savedPreferences.preferences).toMatchObject(preferenceInput)
  expect(JSON.stringify(savedPreferences)).not.toContain('SECRET_TOKEN_VALUE')
  expect(
    await fixture.db
      .select({ token: userEmailPreferencesTable.unsubscribeToken })
      .from(userEmailPreferencesTable)
      .where(eq(userEmailPreferencesTable.userId, 'owner')),
  ).toEqual([{ token: 'SECRET_TOKEN_VALUE' }])
})

test('rejects invalid or extra fields without changing owner data', async () => {
  const { fixture, principal, result } = await setup()
  const ownerWrite = principal('owner', ['profile:read', 'profile:write'])

  const extraProfile = { bio: 'ok', userId: 'other' }

  for (const raw of [
    {},
    { bio: 'x'.repeat(501) },
    extraProfile,
    { username: '' },
    { image: 'x'.repeat(2049) },
  ]) {
    expect(
      await result(
        Effect.flatMap(ProfileMcpService, (service) => service.updateMyProfile(raw)),
        ownerWrite,
      ),
    ).toHaveProperty('failure.code', 'invalid_input')
  }

  for (const links of [
    [link('bandcamp', 'ftp://bandcamp.test/x', 0)],
    [link('bandcamp', 'https://bandcamp.test/a', 0), link('twitter', 'https://twitter.test/b', 0)],
    Array.from({ length: 51 }, (_, index) =>
      link('bandcamp', `https://bandcamp.test/${index}`, index),
    ),
  ]) {
    expect(
      await result(
        Effect.flatMap(ProfileMcpService, (service) => service.replaceMySocialLinks({ links })),
        ownerWrite,
      ),
    ).toHaveProperty('failure.code', 'invalid_input')
  }

  const extraPreferences = { promotionalEnabled: true, userId: 'other' }

  for (const raw of [{}, extraPreferences]) {
    expect(
      await result(
        Effect.flatMap(ProfileMcpService, (service) => service.updateMyEmailPreferences(raw)),
        ownerWrite,
      ),
    ).toHaveProperty('failure.code', 'invalid_input')
  }

  expect(await fixture.db.select({ bio: user.bio }).from(user).where(eq(user.id, 'owner'))).toEqual(
    [{ bio: 'Owner bio' }],
  )
  expect(
    await fixture.db
      .select({ url: userSocialLinks.url })
      .from(userSocialLinks)
      .where(eq(userSocialLinks.userId, 'owner')),
  ).toEqual([{ url: 'https://bandcamp.test/owner' }])
})
