import { useAtomValue } from '@effect/atom-react'
import { Effect } from 'effect'
import { AsyncResult } from 'effect/reactivity'
import * as Atom from 'effect/reactivity/Atom'
import { useMemo } from 'react'

import { findMusicDetails } from '@/api/musicDetails'

const pauseInTyping = '600 millis'

export function useMusicDetails(link: string | null) {
  const atom = useMemo(
    () =>
      Atom.make(
        link
          ? Effect.sleep(pauseInTyping).pipe(Effect.andThen(findMusicDetails(link)))
          : Effect.succeed(null),
      ),
    [link],
  )

  const result = useAtomValue(atom)

  return {
    found: AsyncResult.isSuccess(result) ? result.value : null,
    looking: AsyncResult.isWaiting(result),
  }
}
