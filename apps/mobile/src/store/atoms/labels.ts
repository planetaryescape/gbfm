import { LabelListResponse, LabelResponse } from '@gbfm/api/music'
import { Schema } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { getLabel, getLabels } from '@/api/labels'
import { makeCachedAtom } from '@/store/diskCache'

export const labelsAtom = makeCachedAtom('labels-v1', LabelListResponse, getLabels)

export const labelFamily = Atom.family((slug: string) =>
  makeCachedAtom(`label-v1-${slug}`, Schema.NullOr(LabelResponse), getLabel(slug)),
)
