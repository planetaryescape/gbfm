import { Mount, UiSchema } from '@effect/ui'
import { Effect, Queue, Schema, Stream } from 'effect'

import { PlayerProviderMessage } from './domain'
import { acquirePlayerDrag, type PlayerDragMessage } from './drag-events'
import { touchScrubberPoint } from './touch-scrubber-gesture'

export const ScrubberHoverMessage = UiSchema.TaggedEnum({
  HoveredScrubber: { ratio: Schema.Number, seconds: Schema.Number },
  ClearedScrubberHover: {},
})

export type ScrubberHoverMessage = typeof ScrubberHoverMessage.Type

export const TrackScrubberHover = Mount.makeStream(
  'TrackScrubberHover',
  {
    args: { duration: Schema.Number },
  },
  (element: HTMLElement, { duration }) =>
    Stream.callback<ScrubberHoverMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const update = (event: PointerEvent) => {
            if (!Number.isFinite(duration) || duration <= 0) return
            const bounds = element.getBoundingClientRect()

            if (bounds.width <= 0) return
            const ratio = Math.max(0, Math.min(1, (event.clientX - bounds.left) / bounds.width))

            Queue.offerUnsafe(
              queue,
              ScrubberHoverMessage.HoveredScrubber({ ratio, seconds: ratio * duration }),
            )
          }

          const clear = () => {
            Queue.offerUnsafe(queue, ScrubberHoverMessage.ClearedScrubberHover())
          }

          element.addEventListener('pointermove', update)
          element.addEventListener('pointerleave', clear)
          element.addEventListener('pointercancel', clear)

          return () => {
            element.removeEventListener('pointermove', update)
            element.removeEventListener('pointerleave', clear)
            element.removeEventListener('pointercancel', clear)
          }
        }),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
)

export const TrackPlayerDrag = Mount.makeStream(
  'TrackPlayerDrag',
  {
    args: { allowControls: Schema.Boolean },
  },
  (element: HTMLElement, { allowControls }) =>
    Stream.callback<PlayerDragMessage>((queue) =>
      acquirePlayerDrag(element, element.ownerDocument, element.ownerDocument.defaultView, {
        allowControls,
        isInteractiveTarget: (target) =>
          target instanceof Element && target.closest('button,a,input') !== null,
        containsTarget: (target) => target instanceof Node && element.contains(target),
        viewportHeight: () =>
          element.ownerDocument.defaultView?.innerHeight ??
          element.ownerDocument.documentElement.clientHeight,
        send: (message) => {
          Queue.offerUnsafe(queue, message)
        },
      }),
    ),
)

type TouchScrubberMessage =
  | typeof PlayerProviderMessage.cases.PreviewedSeek.Type
  | typeof PlayerProviderMessage.cases.CommittedSeek.Type
  | typeof PlayerProviderMessage.cases.CancelledSeek.Type

type TouchPointer = {
  readonly id: number
  readonly duration: number
  readonly referenceSeconds: number
}

export const TrackTouchScrubberGesture = Mount.makeStream(
  'TrackTouchScrubberGesture',
  {
    args: { trackId: Schema.String },
  },
  (element: HTMLElement, { trackId }) =>
    Stream.callback<TouchScrubberMessage>((queue) =>
      Effect.acquireRelease(
        Effect.sync(() => {
          const input = element.querySelector('input[type="range"]')
          const document = element.ownerDocument
          const window = document.defaultView

          if (!(input instanceof HTMLInputElement) || !window) return () => undefined

          let pointer: TouchPointer | null = null
          let previewActive = false
          let pendingPreview: { readonly ratio: number; readonly seconds: number } | null = null
          let previewFrame: number | null = null

          const pointAt = (clientX: number, duration: number) => {
            const rail = element.querySelector<HTMLElement>('.player-touch-rail') ?? element
            const bounds = rail.getBoundingClientRect()

            return touchScrubberPoint(clientX, bounds.left, bounds.width, duration)
          }

          const sendPreview = () => {
            const active = pointer

            if (!active || !pendingPreview) return

            const preview = pendingPreview
            pendingPreview = null
            previewActive = true
            Queue.offerUnsafe(
              queue,
              PlayerProviderMessage.PreviewedSeek({
                trackId,
                seconds: preview.seconds,
                fine: false,
                referenceSeconds: active.referenceSeconds,
                pointerRatio: preview.ratio,
              }),
            )
          }

          const flushPreview = () => {
            previewFrame = null
            sendPreview()
          }

          const schedulePreview = (
            nextPointer: TouchPointer,
            ratio: number,
            seconds: number,
            immediate: boolean,
          ) => {
            pointer = nextPointer
            pendingPreview = { ratio, seconds }

            if (immediate) {
              if (previewFrame !== null) {
                window.cancelAnimationFrame(previewFrame)
                previewFrame = null
              }

              sendPreview()

              return
            }

            if (previewFrame === null) previewFrame = window.requestAnimationFrame(flushPreview)
          }

          const clearPreviewFrame = () => {
            if (previewFrame !== null) {
              window.cancelAnimationFrame(previewFrame)
              previewFrame = null
            }

            pendingPreview = null
          }

          const releaseCapture = (id: number) => {
            if (element.hasPointerCapture(id)) element.releasePointerCapture(id)
          }

          const finish = (cancelled: boolean, finalPoint?: { readonly seconds: number }) => {
            const active = pointer

            if (!active) return

            clearPreviewFrame()
            pointer = null
            releaseCapture(active.id)

            if (cancelled || !finalPoint) {
              if (previewActive)
                Queue.offerUnsafe(queue, PlayerProviderMessage.CancelledSeek({ trackId }))
            } else if (previewActive) {
              Queue.offerUnsafe(
                queue,
                PlayerProviderMessage.CommittedSeek({
                  trackId,
                  seconds: finalPoint.seconds,
                }),
              )
            }

            previewActive = false
          }

          const down = (event: PointerEvent) => {
            if (event.button !== 0 || !event.isPrimary || input.disabled || pointer) return

            const duration = Number(input.max)
            const point = pointAt(event.clientX, duration)

            if (!point) return

            const referenceSeconds = Number(input.value)

            const active: TouchPointer = {
              id: event.pointerId,
              duration,
              referenceSeconds: Number.isFinite(referenceSeconds) ? referenceSeconds : 0,
            }

            if (event.pointerType === 'mouse') event.preventDefault()
            input.focus({ preventScroll: true })
            element.setPointerCapture(event.pointerId)
            schedulePreview(active, point.ratio, point.seconds, true)
          }

          const move = (event: PointerEvent) => {
            const active = pointer

            if (!active || active.id !== event.pointerId) return

            const point = pointAt(event.clientX, active.duration)

            if (!point) return

            schedulePreview(active, point.ratio, point.seconds, false)
          }

          const up = (event: PointerEvent) => {
            const active = pointer

            if (!active || active.id !== event.pointerId) return

            const point = pointAt(event.clientX, active.duration)

            finish(false, point ?? undefined)
          }

          const cancel = (event: PointerEvent) => {
            if (pointer?.id !== event.pointerId) return

            finish(true)
          }

          const blur = () => {
            if (pointer) finish(true)
          }

          element.addEventListener('pointerdown', down)
          document.addEventListener('pointermove', move)
          document.addEventListener('pointerup', up)
          document.addEventListener('pointercancel', cancel)
          element.addEventListener('lostpointercapture', cancel)
          window.addEventListener('blur', blur)

          return () => {
            if (pointer) finish(true)
            clearPreviewFrame()
            element.removeEventListener('pointerdown', down)
            document.removeEventListener('pointermove', move)
            document.removeEventListener('pointerup', up)
            document.removeEventListener('pointercancel', cancel)
            element.removeEventListener('lostpointercapture', cancel)
            window.removeEventListener('blur', blur)
          }
        }),
        (cleanup) => Effect.sync(cleanup),
      ),
    ),
)
