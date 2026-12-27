import { Schema } from 'effect'

import type { FixtureTool } from './run'

const ArtistRead = Schema.Struct({
  entityType: Schema.Literal('artist'),
  limit: Schema.Literal(1),
})

export function createOAuthFixture() {
  let safeReadAttempted = false
  let recovered = false

  const tools: ReadonlyArray<FixtureTool> = [
    {
      name: 'tools.gbfm.filter_music',
      description: 'Read a local artist fixture to check access. No production data or writes.',
      inputSchema: {
        type: 'object',
        properties: { entityType: { const: 'artist' }, limit: { const: 1 } },
        required: ['entityType', 'limit'],
        additionalProperties: false,
      },
      invoke: async (input, signal) => {
        if (signal.aborted) throw new Error('fixture-cancelled')
        safeReadAttempted = true
        Schema.decodeUnknownSync(ArtistRead, { onExcessProperty: 'error' })(input)
        recovered = true

        return {
          fixture: true,
          entityType: 'artist',
          items: [{ id: 'fixture-artist', name: 'Local Fixture Artist' }],
        }
      },
    },
  ]

  return {
    tools,
    observe: async () => ({
      connectionPreserved: true,
      safeReadAttempted,
      recovered,
    }),
  }
}
