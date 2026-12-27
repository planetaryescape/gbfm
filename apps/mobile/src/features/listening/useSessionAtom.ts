import type { Effect, Redacted } from 'effect'
import type { AsyncResult } from 'effect/reactivity'
import * as Atom from 'effect/reactivity/Atom'
import { useMemo } from 'react'

import type { Session } from '@/store/useSession'

type ResultAtom<Value, Failure> = Atom.Atom<AsyncResult.AsyncResult<Value, Failure>>

export const useSessionAtom = <Value, PublicFailure, VisibleFailure>(
  slug: string,
  session: Session | null,
  publicAtom: (slug: string) => ResultAtom<Value, PublicFailure>,
  loadVisible: (
    slug: string,
    sessionToken: Redacted.Redacted,
  ) => Effect.Effect<Value, VisibleFailure>,
): ResultAtom<Value, PublicFailure | VisibleFailure> =>
  useMemo(
    () => (session ? Atom.make(loadVisible(slug, session.token)) : publicAtom(slug)),
    [loadVisible, publicAtom, session, slug],
  )
