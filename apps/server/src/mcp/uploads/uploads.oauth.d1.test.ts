import { eq } from 'drizzle-orm'
import { Effect, Layer, Redacted, Schema } from 'effect'
import { expect, test } from 'vitest'

import { user } from '@/db/auth.schema'
import { oauthResource } from '@/db/oauth.schema'
import { uploadAssetsTable } from '@/db/upload-asset.schema'
import { ConfigService } from '@/services/config.service'
import { makeRecordingEmailTransport } from '@/services/email-transport.service'
import {
  ObjectStoreClient,
  type ObjectStoreClient as ObjectStoreClientType,
} from '@/services/storage/object-store-client'
import { createEditorialOAuthFixture, OAuthTokens } from '@/test/editorial-oauth'
import { createTestWebHandler } from '@/test/http-handler'

const Envelope = Schema.Struct({
  result: Schema.Struct({
    isError: Schema.optionalKey(Schema.Boolean),
    structuredContent: Schema.optionalKey(Schema.Unknown),
    content: Schema.Array(
      Schema.Struct({ type: Schema.String, text: Schema.optionalKey(Schema.String) }),
    ),
  }),
})

const uploadToolNames = [
  'abort_multipart_upload',
  'complete_multipart_upload',
  'get_multipart_upload_status',
  'init_audio_multipart_upload',
  'prepare_image_upload',
  'presign_multipart_part',
]

const makeStorage = () => {
  const unexpected = () => Promise.reject(new Error('Unexpected storage operation'))
  const multipart = new Map<string, { readonly key: string }>()
  const presignedParts: Array<string> = []
  const listedUploads: Array<string> = []
  const aborted: Array<string> = []
  let uploadCounter = 0

  const storage: ObjectStoreClientType = {
    provider: 'r2',
    putObject: unexpected,
    presignPutObject: ({ key }) => Promise.resolve(`https://storage.test/put/${key}`),
    deleteObject: unexpected,
    copyObject: unexpected,
    headObject: async () => null,
    listObjects: unexpected,
    listBuckets: unexpected,
    createMultipartUpload: async ({ key }) => {
      const uploadId = `upload-${++uploadCounter}`

      multipart.set(uploadId, { key })

      return uploadId
    },
    presignUploadPart: ({ key, uploadId, partNumber }) => {
      presignedParts.push(`${key}:${uploadId}:${partNumber}`)

      return Promise.resolve(`https://storage.test/part/${key}/${uploadId}/${partNumber}`)
    },
    completeMultipartUpload: unexpected,
    abortMultipartUpload: async (_bucket, key, uploadId) => {
      aborted.push(`${key}:${uploadId}`)
      multipart.delete(uploadId)
    },
    listMultipartParts: async (_bucket, _key, uploadId) => {
      listedUploads.push(uploadId)

      return []
    },
  }

  return { storage, presignedParts, listedUploads, aborted }
}

test('production registry discovers upload tools only for assets:upload and enforces ownership and live account state', async () => {
  await using fixture = await createEditorialOAuthFixture()
  const scopes = 'assets:upload content:read offline_access'
  const client = await fixture.register(scopes)
  const email = makeRecordingEmailTransport()
  const storage = makeStorage()

  await fixture.db.update(oauthResource).set({ allowedScopes: JSON.stringify(scopes.split(' ')) })

  const denied = await fixture.request(
    `/oauth2/authorize?${fixture.authorizationQuery(client, 'assets:upload offline_access')}`,
    undefined,
    'reader',
  )

  expect(denied.status).toBe(403)

  const issue = async (actor: string, granted: string) =>
    Schema.decodeUnknownSync(OAuthTokens)(
      await (
        await fixture.exchange(client, await fixture.authorize(client, actor, granted))
      ).json(),
    ).access_token

  const uploadToken = await issue('owner', 'assets:upload offline_access')
  const otherUploadToken = await issue('other', 'assets:upload offline_access')
  const contentToken = await issue('owner', 'content:read offline_access')

  const app = createTestWebHandler(
    fixture.db.$client,
    email.layer,
    Layer.succeed(ObjectStoreClient, storage.storage),
    undefined,
    Layer.succeed(ConfigService, {
      ...fixture.config,
      auth: {
        ...fixture.config.auth,
        betterAuthSecret: 'disposable-test-secret-with-at-least-32-chars',
      },
    }),
  )

  try {
    const rpc = (token: Redacted.Redacted, method: string, name?: string, args: Schema.Json = {}) =>
      app.handler(
        new Request(fixture.config.mcp.resourceUrl, {
          method: 'POST',
          headers: {
            accept: 'application/json, text/event-stream',
            'content-type': 'application/json',
            'mcp-protocol-version': '2026-07-28',
            'mcp-method': method,
            'mcp-name': name ?? '',
            authorization: `Bearer ${Redacted.value(token)}`,
          },
          body: JSON.stringify({
            jsonrpc: '2.0',
            id: 1,
            method,
            params: {
              name,
              arguments: args,
              _meta: {
                'io.modelcontextprotocol/protocolVersion': '2026-07-28',
                'io.modelcontextprotocol/clientCapabilities': {},
              },
            },
          }),
        }),
      )

    const names = async (token: Redacted.Redacted) =>
      Schema.decodeUnknownSync(
        Schema.Struct({
          result: Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
        }),
      )(await (await rpc(token, 'tools/list', '')).json())
        .result.tools.map((tool) => tool.name)
        .filter((name) => uploadToolNames.includes(name))
        .toSorted()

    expect(await names(uploadToken)).toEqual(uploadToolNames)
    expect(await names(otherUploadToken)).toEqual(uploadToolNames)
    expect(await names(contentToken)).toEqual([])

    const call = async (token: Redacted.Redacted, name: string, args: Schema.Json) => {
      const response = await rpc(token, 'tools/call', name, args)

      expect(response.status).toBe(200)

      return Schema.decodeUnknownSync(Envelope)(await response.json()).result
    }

    const args = { fileName: 'avatar.png', contentType: 'image/png', fileSize: 12 }
    const prepared = await call(uploadToken, 'prepare_image_upload', args)

    expect(prepared.isError).not.toBe(true)

    const upload = Schema.decodeUnknownSync(
      Schema.Struct({
        upload: Schema.Struct({ key: Schema.String, publicUrl: Schema.String }),
      }),
    )(prepared.structuredContent)

    expect(upload.upload.key).toMatch(/^private\/owner\/image\/[0-9a-f-]+\/avatar\.png$/)
    expect(
      await fixture.db
        .select({ status: uploadAssetsTable.status })
        .from(uploadAssetsTable)
        .where(eq(uploadAssetsTable.key, upload.upload.key)),
    ).toEqual([{ status: 'pending' }])

    const scopeDenied = await call(contentToken, 'prepare_image_upload', args)

    expect(scopeDenied).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('access_denied') }],
    })

    const ownerMultipart = await call(uploadToken, 'init_audio_multipart_upload', {
      fileName: 'mix.mp3',
      contentType: 'audio/mpeg',
      fileSize: 10,
      fileType: 'audio',
    })

    expect(ownerMultipart.isError).not.toBe(true)

    const multipart = Schema.decodeUnknownSync(
      Schema.Struct({ upload: Schema.Struct({ key: Schema.String, uploadId: Schema.String }) }),
    )(ownerMultipart.structuredContent).upload

    expect(
      await call(otherUploadToken, 'presign_multipart_part', {
        key: multipart.key,
        uploadId: multipart.uploadId,
        partNumber: 1,
      }),
    ).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('invalid_input') }],
    })
    expect(
      await call(otherUploadToken, 'get_multipart_upload_status', {
        key: multipart.key,
        uploadId: multipart.uploadId,
      }),
    ).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('invalid_input') }],
    })
    expect(
      await call(otherUploadToken, 'abort_multipart_upload', {
        key: multipart.key,
        uploadId: multipart.uploadId,
      }),
    ).toMatchObject({
      isError: true,
      content: [{ type: 'text', text: expect.stringContaining('invalid_input') }],
    })
    expect(storage.presignedParts).toEqual([])
    expect(storage.listedUploads).toEqual([])
    expect(storage.aborted).toEqual([])

    const part = await call(uploadToken, 'presign_multipart_part', {
      key: multipart.key,
      uploadId: multipart.uploadId,
      partNumber: 1,
    })

    expect(part.isError).not.toBe(true)
    expect(storage.presignedParts).toEqual([`${multipart.key}:${multipart.uploadId}:1`])

    const aborted = await call(uploadToken, 'abort_multipart_upload', {
      key: multipart.key,
      uploadId: multipart.uploadId,
    })

    expect(aborted.isError).not.toBe(true)
    expect(storage.aborted).toEqual([`${multipart.key}:${multipart.uploadId}`])

    await fixture.db.update(user).set({ banned: true }).where(eq(user.id, 'owner'))
    expect((await rpc(uploadToken, 'tools/list', '')).status).toBe(401)
    await fixture.db.update(user).set({ banned: false }).where(eq(user.id, 'owner'))
    expect((await rpc(uploadToken, 'tools/list', '')).status).toBe(200)
    await Effect.runPromise(fixture.service.disconnect(fixture.userId, client))
    expect((await rpc(uploadToken, 'tools/list', '')).status).toBe(401)
  } finally {
    await app.dispose()
  }
}, 30_000)
