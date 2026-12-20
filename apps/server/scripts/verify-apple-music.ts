import { AppleCatalog, catalogLayer, developerToken } from '@planetaryescape/opensound/apple-effect'
import { Effect, ManagedRuntime, Match, Redacted, Result } from 'effect'

const songIds = [
  '6796761362',
  '1425245232',
  '193085790',
  '1469580983',
  '1571406413',
  '1709002438',
  '6796761366',
  '703992004',
  '1634647313',
  '302138066',
  '1440856228',
]

export const verifyAppleMusic = Effect.gen(function* () {
  const catalog = yield* AppleCatalog

  const songs = yield* Effect.forEach(songIds, (id) => catalog.song('za', id).pipe(Effect.result), {
    concurrency: 2,
  })

  const codes = songs.flatMap((song) =>
    Result.match(song, {
      onFailure: () => [],
      onSuccess: ({ attributes }) => (attributes.isrc ? [attributes.isrc] : []),
    }),
  )

  const candidates = codes.length ? yield* catalog.songsByIsrc('za', codes) : []

  return songs.map((song, index) =>
    Result.match(song, {
      onFailure: (error) => ({
        id: songIds[index],
        verified: false,
        error: Match.value(error).pipe(
          Match.tag('AppleHttpError', ({ status }) => `HTTP ${status}`),
          Match.tag('AppleAuthError', ({ phase }) => `Authentication: ${phase}`),
          Match.tag('AppleInputError', 'AppleTransportError', 'AppleResponseError', (e) => e._tag),
          Match.exhaustive,
        ),
      }),
      onSuccess: ({ id, attributes }) => {
        const editions = candidates.filter((item) => item.attributes.isrc === attributes.isrc)

        return {
          id,
          ...attributes,
          editions: editions.length,
          verified: editions.some((item) => item.id === id),
        }
      },
    }),
  )
})

if (import.meta.main) {
  const token = developerToken({
    teamId: process.env.APPLE_MUSIC_TEAM_ID?.trim() ?? '',
    keyId: process.env.APPLE_MUSIC_KEY_ID?.trim() ?? '',
    privateKey: Redacted.make(process.env.APPLE_MUSIC_PRIVATE_KEY?.trim() ?? ''),
  })

  const runtime = ManagedRuntime.make(catalogLayer({ token }))

  const result = await runtime
    .runPromise(verifyAppleMusic.pipe(Effect.timeout('90 seconds'), Effect.result))
    .finally(() => runtime.dispose())

  Result.match(result, {
    onFailure: (error) => {
      process.stderr.write(`Apple Music verification failed: ${error._tag}\n`)
      process.exitCode = 1
    },
    onSuccess: (rows) => {
      for (const row of rows) process.stdout.write(`${JSON.stringify(row)}\n`)

      if (rows.some((row) => !row.verified)) process.exitCode = 1
    },
  })
}
