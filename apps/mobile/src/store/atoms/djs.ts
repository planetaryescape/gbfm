import { ListDjsResponse } from '@gbfm/api/user'
import { Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { Dj, getDj, getDjs } from '@/api/djs'
import { makeCachedAtom } from '@/store/diskCache'

export const djsAtom = makeCachedAtom('djs-v1', ListDjsResponse, getDjs)

export const djFamily = Atom.family((username: string) =>
  makeCachedAtom(`dj-v1-${username}`, Schema.NullOr(Dj), getDj(username)),
)
