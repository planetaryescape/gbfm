import { GetAudioByTypeResponse } from '@gbfm/api/audio'

import { getMixes } from '@/api/audio'
import { makeCachedAtom } from '@/store/diskCache'

export type Mix = (typeof GetAudioByTypeResponse.Type)['data'][number]

export const mixesAtom = makeCachedAtom('mixes-v1', GetAudioByTypeResponse.fields.data, getMixes)
