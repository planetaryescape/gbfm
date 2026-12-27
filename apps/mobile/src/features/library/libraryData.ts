import { Redacted } from 'effect'
import * as Atom from 'effect/reactivity/Atom'

import { loadPile } from '@/api/pile'
import { loadReminders } from '@/api/reminders'
import { loadSavedMusic } from '@/api/savedMusic'
import { authState } from '@/store/auth'
import type { Session } from '@/store/useSession'

import { makeAccountData } from './accountData'

const activeSession = (session: Session) =>
  Atom.make((get) => {
    const { user, sessionToken } = get(authState)

    return user?.id === session.identity && sessionToken === Redacted.value(session.token)
  })

export const savedMusicData = Atom.family((session: Session) =>
  makeAccountData(loadSavedMusic(session.token), activeSession(session)),
)

export const pileData = Atom.family((session: Session) =>
  makeAccountData(loadPile(session.token), activeSession(session)),
)

export const remindersData = Atom.family((session: Session) =>
  makeAccountData(loadReminders(session.token), activeSession(session)),
)
