import { Effect, Redacted } from 'effect'
import type { AsyncResult } from 'effect/reactivity/AsyncResult'
import * as Atom from 'effect/reactivity/Atom'

import { readAudioDetail } from '@/api/audioReader'
import { useAuthIdentity, useAuthStore } from '@/store/auth'

type DetailKey = {
  readonly slug: string
  readonly identity: string | null
  readonly sessionToken: string | null
}

const mixDetailFamily = Atom.family(({ slug, sessionToken }: DetailKey) =>
  Atom.make(readAudioDetail('mix', slug, sessionToken ? Redacted.make(sessionToken) : null)),
)

type Detail = Effect.Success<ReturnType<typeof readAudioDetail>>

const noDetailAtom = Atom.make(Effect.succeed<Detail | null>(null))

/** In memory only, and separate for each session, because a draft's detail is private. */
export const useMixDetailAtom = (
  track: { readonly type: string; readonly slug: string } | null,
): Atom.Atom<AsyncResult<Detail | null, Effect.Error<ReturnType<typeof readAudioDetail>>>> => {
  const identity = useAuthIdentity()
  const sessionToken = useAuthStore((session) => session.sessionToken)

  return track?.type === 'mix'
    ? mixDetailFamily({ slug: track.slug, identity, sessionToken })
    : noDetailAtom
}
