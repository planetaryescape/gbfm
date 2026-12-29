import { useAtomValue } from '@effect/atom-react'
import { AsyncResult } from 'effect/reactivity'

import { type Mix, mixesAtom } from '@/store/atoms/mixes'

const none: ReadonlyArray<Mix> = []

export const useMixCatalogue = () => AsyncResult.getOrElse(useAtomValue(mixesAtom), () => none)
