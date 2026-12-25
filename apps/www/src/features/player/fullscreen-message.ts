import { UiSchema } from '@effect/ui'
import { Schema } from 'effect'

import { PlayerControlMessage } from './domain'

export const FullscreenLocalMessage = UiSchema.TaggedEnum({
  SetTracklistOpen: { open: Schema.Boolean },
})

export const FullscreenMessage = Schema.Union([PlayerControlMessage, FullscreenLocalMessage])

export type FullscreenMessage = typeof FullscreenMessage.Type
