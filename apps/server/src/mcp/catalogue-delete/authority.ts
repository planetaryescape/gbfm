import { Effect, Option } from 'effect'

import { CommandAuthority } from '../command-authority'
import { McpToolError } from '../contracts'

export const requestCatalogueDeleteAuthority = Effect.fn('CatalogueDelete.requestAuthority')(
  function* () {
    const authority = yield* Effect.serviceOption(CommandAuthority)

    if (Option.isNone(authority))
      return yield* new McpToolError({
        code: 'access_denied',
        message: 'Catalogue delete authority required.',
      })

    return authority.value
  },
)
