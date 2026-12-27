import { CompiledAudioResponse } from '@gbfm/api/audio'
import { Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { getMixDetail } from '@/api/mixDetail'
import { makeCachedAtom } from '@/store/diskCache'

const MixDetailCacheSchema = Schema.NullOr(CompiledAudioResponse)

export const mixDetailFamily = Atom.family((slug: string) =>
  makeCachedAtom(`mix-detail-v1-${slug}`, MixDetailCacheSchema, getMixDetail(slug)),
)
