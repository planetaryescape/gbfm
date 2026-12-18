import { fstatSync, readFileSync, writeFileSync } from 'node:fs'

import { Option, Schema } from 'effect'

const Action = Schema.Literals(['create', 'read', 'rotate'])

const ResponseBody = Schema.Struct({
  client_id: Schema.NonEmptyString,
  client_secret: Schema.optional(Schema.NonEmptyString),
  status: Schema.optional(Schema.Literals(['ready', 'mismatch', 'absent'])),
})

const run = async () => {
  const action = Schema.decodeUnknownOption(Action)(Bun.argv[2]).pipe(Option.getOrUndefined)
  const issuer = URL.parse(Bun.argv[3] ?? '')

  if (
    !action ||
    issuer?.protocol !== 'https:' ||
    issuer.pathname !== '/auth' ||
    issuer.username ||
    issuer.password ||
    issuer.search ||
    issuer.hash ||
    Bun.argv.length !== 4
  ) {
    throw new Error(
      'Usage: bun --no-env-file run scripts/listening-room-client.ts <read|create|rotate> https://<gbfm-api>/auth (admin session cookie on fd 3; secure credential sink on fd 4 for create/rotate)',
    )
  }

  if (!fstatSync(3).isFIFO() || (action !== 'read' && !fstatSync(4).isFIFO()))
    throw new Error('Connect the administrator session and credential sink through private pipes')

  const cookie = readFileSync(3, 'utf8').trim()

  if (!/^(?:__Secure-)?better-auth\.session_token=[A-Za-z0-9._~%+-]{16,1024}$/.test(cookie))
    throw new Error('Expected a GBFM administrator session cookie on fd 3')

  const response = await fetch(
    new URL(`${issuer.pathname}/listening-room/managed-client`, issuer),
    {
      method: 'POST',
      redirect: 'error',
      headers: {
        'content-type': 'application/json',
        accept: 'application/json',
        origin: issuer.origin,
        cookie,
      },
      body: JSON.stringify({ action }),
      signal: AbortSignal.timeout(15_000),
    },
  ).catch(() => undefined)

  if (!response?.ok)
    throw new Error(
      `Managed client request failed (${response?.status ?? 'no acknowledgement'}); inspect with read before retrying`,
    )

  const value = Schema.decodeUnknownOption(ResponseBody)(
    await response.json().catch(() => null),
  ).pipe(Option.getOrUndefined)

  if (!value || (action === 'read' ? !value.status : !value.client_secret))
    throw new Error('Unexpected managed client response; inspect with read before retrying')

  if (value.client_secret) {
    try {
      writeFileSync(4, `${value.client_secret}\n`)
    } catch {
      throw new Error('Secure credential sink failed; inspect with read before retrying')
    }
  }

  process.stdout.write(`${value.client_id}: ${value.status ?? 'ready'}\n`)
}

try {
  await run()
} catch (error) {
  const reason =
    error instanceof Error && !('code' in error)
      ? error.message
      : 'Private pipe could not be opened'

  process.stderr.write(`${reason}\n`)
  process.exitCode = 1
}
