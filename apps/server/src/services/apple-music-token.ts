import { Clock, Effect, Redacted, Schema } from 'effect'

import { MusicScraperError } from './music-scraper-error'

export const AppleMusicCredentials = Schema.Struct({
  teamId: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/)),
  keyId: Schema.String.check(Schema.isPattern(/^[A-Z0-9]{10}$/)),
  privateKey: Schema.Redacted(Schema.NonEmptyString),
})

export type AppleMusicCredentials = typeof AppleMusicCredentials.Type

const base64url = (value: string) =>
  btoa(value).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '')

const tokenFailure = (phase: 'key_import' | 'sign') =>
  new MusicScraperError({
    provider: 'apple_music',
    statusCode: 503,
    message: `Apple Music developer authentication unavailable (${phase}).`,
  })

export const signAppleMusicDeveloperToken = (
  credentials: AppleMusicCredentials,
  subtle: Pick<SubtleCrypto, 'importKey' | 'sign'> = crypto.subtle,
  browser?: { readonly origin: string; readonly lifetimeSeconds: number },
) =>
  Effect.gen(function* () {
    const now = Math.floor((yield* Clock.currentTimeMillis) / 1000)
    const header = base64url(JSON.stringify({ alg: 'ES256', kid: credentials.keyId }))

    const claims = base64url(
      JSON.stringify({
        iss: credentials.teamId,
        iat: now - 30,
        exp: now + (browser?.lifetimeSeconds ?? 300),
        origin: browser ? [browser.origin] : undefined,
      }),
    )

    const unsigned = `${header}.${claims}`

    const key = yield* Effect.tryPromise({
      try: async () => {
        const pem = Redacted.value(credentials.privateKey)
          .replace('-----BEGIN PRIVATE KEY-----', '')
          .replace('-----END PRIVATE KEY-----', '')
          .replaceAll(/\s/g, '')

        return await subtle.importKey(
          'pkcs8',
          Uint8Array.from(atob(pem), (character) => character.charCodeAt(0)),
          { name: 'ECDSA', namedCurve: 'P-256' },
          false,
          ['sign'],
        )
      },
      catch: () => tokenFailure('key_import'),
    })

    const signature = yield* Effect.tryPromise({
      try: () =>
        subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, new TextEncoder().encode(unsigned)),
      catch: () => tokenFailure('sign'),
    })

    return Redacted.make(
      `${unsigned}.${base64url(String.fromCharCode(...new Uint8Array(signature)))}`,
    )
  })
