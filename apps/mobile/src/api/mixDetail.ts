import type { CompiledAudioResponse } from '@gbfm/api/audio'
import { Effect, type Redacted } from 'effect'

import { readAudioDetail } from './audioReader'

export type MixDetail = typeof CompiledAudioResponse.Type

const readMix = (slug: string, sessionToken: Redacted.Redacted | null) =>
  readAudioDetail('mix', slug, sessionToken).pipe(
    Effect.map((mix): MixDetail | null => mix),
    Effect.catchTag('NotFound', () => Effect.succeed(null)),
  )

export const getMixDetail = (slug: string) =>
  readMix(slug, null).pipe(Effect.map((mix) => (mix?.draft ? null : mix)))

export const getVisibleMixDetail = Effect.fn('Audio.getVisibleMixDetail')(
  (slug: string, sessionToken: Redacted.Redacted) => readMix(slug, sessionToken),
)
