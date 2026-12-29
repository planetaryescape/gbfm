import { Fragment, type ReactNode } from 'react'

import { LoadingRows } from '@/components/LoadingRows'
import { SignInPrompt } from '@/components/SignInPrompt'
import { useAuthReady } from '@/store/auth'
import { type Session, useSession } from '@/store/useSession'

export function SignedInOnly({
  detail,
  children,
}: {
  readonly detail: string
  readonly children: (session: Session) => ReactNode
}) {
  const ready = useAuthReady()
  const session = useSession()

  if (session) return <Fragment key={session.identity}>{children(session)}</Fragment>

  return ready ? <SignInPrompt title='Sign in first' detail={detail} /> : <LoadingRows count={3} />
}
