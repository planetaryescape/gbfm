import { RegistryContext, useAtomValue } from '@effect/atom-react'
import { Effect, Fiber, Option, Predicate, Redacted } from 'effect'
import * as Atom from 'effect/reactivity/Atom'
import { randomUUID } from 'expo-crypto'
import {
  type Dispatch,
  type RefObject,
  useCallback,
  useContext,
  useEffect,
  useReducer,
  useRef,
} from 'react'

import { getHttpClient } from '@/api/client'
import {
  FavoriteRequestFailed,
  loadFavorite,
  saveFavorite,
  type FavoriteError,
  type FavoriteTrack,
  type FavoritesConnection,
} from '@/api/favorites'
import { env } from '@/env'
import { membershipScope, writeMembership } from '@/store/membership'
import { useSession, type Session } from '@/store/useSession'

import { dismissFavoriteNoticeAfterDelay } from './favoriteNotice'
import {
  canSave,
  FavoriteEvent,
  favoriteKey,
  FavoriteStatus,
  type FavoriteState,
  initialFavoriteState,
  reduceFavorite,
  statusFor,
  trackFavoriteFor,
} from './favoriteState'

const REQUEST_TIMEOUT = '15 seconds'

const noVersion = Atom.make(0)

const loadingStatus = FavoriteStatus.Loading()

const connect = (sessionToken: string) =>
  getHttpClient.pipe(
    Effect.map((httpClient): FavoritesConnection => ({
      httpClient,
      baseUrl: env.EXPO_PUBLIC_API_URL,
      sessionToken: Redacted.make(sessionToken),
    })),
    Effect.mapError(() => new FavoriteRequestFailed()),
  )

const withConnection = <A>(
  sessionToken: string,
  request: (connection: FavoritesConnection) => Effect.Effect<A, FavoriteError>,
) =>
  connect(sessionToken).pipe(
    Effect.flatMap(request),
    Effect.timeoutOrElse({
      duration: REQUEST_TIMEOUT,
      orElse: () => Effect.fail(new FavoriteRequestFailed()),
    }),
  )

const forkLoad = (
  dispatch: Dispatch<FavoriteEvent>,
  key: string,
  sessionToken: string,
  track: FavoriteTrack,
  observed: RefObject<ObservedMembership | null>,
  owns: () => boolean,
) => {
  dispatch(FavoriteEvent.LoadStarted({ key }))

  return Effect.runFork(
    withConnection(sessionToken, (connection) => loadFavorite(connection, track)).pipe(
      Effect.match({
        onSuccess: ({ favorite, revision }) => {
          if (!owns()) return
          observed.current = { key, revision, requestId: null }
          dispatch(FavoriteEvent.Loaded({ key, favorite }))
        },
        onFailure: (error) => {
          if (owns()) dispatch(FavoriteEvent.Failed({ key, error }))
        },
      }),
    ),
  )
}

const interrupt = (fiber: Fiber.Fiber<unknown, unknown> | null | undefined) => {
  if (fiber) Effect.runFork(Fiber.interrupt(fiber))
}

type PendingSave = {
  readonly key: string
  readonly session: Session
  readonly owner: symbol
  readonly fiber: Fiber.Fiber<void> | null
}

type ObservedMembership = {
  readonly key: string
  readonly revision: number
  readonly requestId: string | null
}

export function useTrackFavorite(track: FavoriteTrack) {
  const registry = useContext(RegistryContext)
  const session = useSession()
  const accountId = session?.identity
  const sessionToken = session ? Redacted.value(session.token) : null
  const version = useAtomValue(session ? membershipScope(session).version : noVersion)

  const [{ session: stateSession, state }, dispatchOwned] = useReducer(
    (
      previous: { readonly session: Session | null; readonly state: FavoriteState },
      update: { readonly session: Session | null; readonly event: FavoriteEvent },
    ) => {
      if (previous.session !== update.session && !Predicate.isTagged(update.event, 'LoadStarted'))
        return previous

      return {
        session: update.session,
        state: reduceFavorite(
          previous.session === update.session ? previous.state : initialFavoriteState(''),
          update.event,
        ),
      }
    },
    { session: null, state: initialFavoriteState('') },
  )

  const dispatch = useCallback(
    (event: FavoriteEvent) => dispatchOwned({ session, event }),
    [session],
  )

  const loadFiber = useRef<Fiber.Fiber<void> | null>(null)
  const pendingSave = useRef<PendingSave | null>(null)
  const observed = useRef<ObservedMembership | null>(null)

  const { id: trackId, type: trackType, slug: trackSlug } = track
  const key = accountId && sessionToken ? favoriteKey(accountId, trackId) : null
  const status = key ? (stateSession === session ? statusFor(state, key) : loadingStatus) : null
  const notice = stateSession === session && state.key === key ? state.notice : null

  useEffect(() => {
    if (!notice || !key) return undefined

    const timer = Effect.runFork(
      dismissFavoriteNoticeAfterDelay(key, notice).pipe(
        Effect.tap((event) => Effect.sync(() => dispatch(event))),
      ),
    )

    return () => interrupt(timer)
  }, [key, notice, dispatch])

  useEffect(() => {
    if (!key || !sessionToken || !session || pendingSave.current) return undefined
    let active = true

    loadFiber.current = forkLoad(
      dispatch,
      key,
      sessionToken,
      {
        id: trackId,
        type: trackType,
        slug: trackSlug,
      },
      observed,
      () =>
        active &&
        registry.get(membershipScope(session).active) &&
        registry.get(membershipScope(session).version) === version,
    )

    return () => {
      active = false
      interrupt(loadFiber.current)
      loadFiber.current = null
    }
  }, [key, sessionToken, trackId, trackType, trackSlug, version, session, registry, dispatch])

  useEffect(
    () => () => {
      const pending = pendingSave.current

      if (pending?.session === session && pending.key === key) {
        interrupt(pending.fiber)
        pendingSave.current = null
      }

      observed.current = null
    },
    [key, session],
  )

  const press = useCallback(() => {
    if (!key || !sessionToken || !session || !status) return
    const owns = () => registry.get(membershipScope(session).active)

    if (!owns()) return

    if (FavoriteStatus.$is('LoadFailed')(status)) {
      interrupt(loadFiber.current)
      loadFiber.current = forkLoad(dispatch, key, sessionToken, track, observed, owns)

      return
    }

    if (!canSave(status) || pendingSave.current?.key === key) return
    const observation = observed.current

    if (!observation || observation.key !== key) return

    const target = !status.favorite

    const mutation = {
      requestId: observation.requestId ?? randomUUID(),
      expectedRevision: observation.revision,
    }

    observed.current = { ...observation, requestId: mutation.requestId }
    const owner = Symbol('favorite-save')
    const ownsSave = () => owns() && pendingSave.current?.owner === owner
    pendingSave.current = { key, session, owner, fiber: null }
    dispatch(FavoriteEvent.SaveStarted({ key }))

    const fiber = Effect.runFork(
      writeMembership(
        registry,
        session,
        `audio:${trackId}`,
        withConnection(sessionToken, (connection) =>
          saveFavorite(connection, track, target, mutation),
        ),
      ).pipe(
        Effect.match({
          onSuccess: (answer) => {
            if (!ownsSave()) return

            if (Option.isNone(answer)) {
              loadFiber.current = forkLoad(dispatch, key, sessionToken, track, observed, owns)

              return
            }

            const { favorite, revision } = answer.value
            observed.current = { key, revision, requestId: null }
            dispatch(FavoriteEvent.Saved({ key, favorite }))
          },
          onFailure: (error) => {
            if (!ownsSave()) return

            if (Predicate.isTagged(error, 'FavoriteConflict')) {
              observed.current = null
              loadFiber.current = forkLoad(dispatch, key, sessionToken, track, observed, owns)
            } else dispatch(FavoriteEvent.Failed({ key, error }))
          },
        }),
        Effect.ensuring(
          Effect.sync(() => {
            if (pendingSave.current?.owner === owner) pendingSave.current = null
          }),
        ),
      ),
    )

    if (pendingSave.current?.owner === owner) pendingSave.current = { key, session, owner, fiber }
  }, [key, sessionToken, track, status, session, registry, trackId, dispatch])

  const favorite = trackFavoriteFor(status)

  return { favorite, press, notice }
}
