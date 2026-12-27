import { Data, Effect } from 'effect'

import { AccountRequestFailed } from '@/api/account'
import { LoginFailed } from '@/api/auth'

export type LoginSubmission =
  | { readonly _tag: 'Idle' }
  | { readonly _tag: 'Submitting' }
  | { readonly _tag: 'Failed'; readonly message: string }

export const LoginSubmission = Data.taggedEnum<LoginSubmission>()

export const idleLoginSubmission = LoginSubmission.Idle()

export const submitLogin = <A, E, R>(
  request: Effect.Effect<A, E, R>,
  updateState: (update: (current: LoginSubmission) => LoginSubmission) => void,
  onDone: () => void,
) =>
  Effect.sync(() => updateState(() => LoginSubmission.Submitting())).pipe(
    Effect.andThen(request),
    Effect.tap(() => Effect.sync(onDone)),
    Effect.catch((error) =>
      Effect.sync(() =>
        updateState(() =>
          LoginSubmission.Failed({
            message:
              error instanceof LoginFailed || error instanceof AccountRequestFailed
                ? error.message
                : 'Unable to sign in right now.',
          }),
        ),
      ),
    ),
    Effect.ensuring(
      Effect.sync(() =>
        updateState((current) =>
          LoginSubmission.$is('Submitting')(current) ? idleLoginSubmission : current,
        ),
      ),
    ),
    Effect.asVoid,
  )
