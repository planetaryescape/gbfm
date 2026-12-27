import { Component, Mount, type View } from '@effect/ui'
import type { Html } from '@effect/ui/html'
import { Cause, Effect, Queue, Schema, Stream } from 'effect'

import { artworkUrl, imageSource, spotlightBannerUrl } from './artwork'

export const spotlightBannerSrcset = (src: string) =>
  artworkUrl(src, 64) === src
    ? undefined
    : [640, 1280, 2048].map((width) => `${artworkUrl(src, width)} ${width}w`).join(', ')

const RevealSpotlightBanner = Mount.make(
  'RevealSpotlightBanner',
  { args: { source: Schema.String } },
  (node: HTMLElement, _args, changes) =>
    changes.pipe(
      Stream.switchMap(({ source }) => {
        const image = node.querySelector<HTMLImageElement>('.spotlight-banner-image')

        if (!image || image.getAttribute('src') !== source) return Stream.empty

        return Stream.callback<'loaded' | 'failed'>((queue) =>
          Effect.acquireRelease(
            Effect.sync(() => {
              node.removeAttribute('data-banner-state')
              const loaded = () => Queue.offerUnsafe(queue, 'loaded')
              const failed = () => Queue.offerUnsafe(queue, 'failed')
              image.addEventListener('load', loaded)
              image.addEventListener('error', failed)

              if (image.complete) {
                if (image.naturalWidth > 0) loaded()
                else failed()
              }

              return () => {
                image.removeEventListener('load', loaded)
                image.removeEventListener('error', failed)
              }
            }),
            (cleanup) => Effect.sync(cleanup),
          ),
        ).pipe(
          Stream.mapEffect((status) => {
            if (status === 'failed')
              return Effect.sync(() => node.setAttribute('data-banner-state', 'failed'))

            return Effect.tryPromise({
              try: () => image.decode(),
              catch: (cause) =>
                new Cause.UnknownError(cause, 'An error occurred in Effect.tryPromise'),
            }).pipe(
              Effect.match({
                onSuccess: () => {
                  if (image.complete && image.naturalWidth > 0)
                    node.setAttribute('data-banner-state', 'ready')
                },
                onFailure: () => {
                  if (image.complete && image.naturalWidth === 0)
                    node.setAttribute('data-banner-state', 'failed')
                },
              }),
            )
          }),
        )
      }),
      Stream.runDrain,
      Effect.as(Component.noop),
    ),
)

export const spotlightBanner = <Message>(
  h: Html.H<Message>,
  src: string,
  alt: string,
): View.Content<Message> => {
  const source = spotlightBannerUrl(src)
  const candidates = spotlightBannerSrcset(src)

  const image = imageSource(h, source)
    .class(candidates ? 'spotlight-banner-image' : 'spotlight-banner')
    .attr('alt', alt)
    .attr('width', '2400')
    .attr('height', '800')
    .attr('srcset', candidates)
    .attr('sizes', '100vw')
    .attr('loading', 'eager')
    .attr('fetchpriority', 'high')
    .attr('decoding', 'async')

  if (!candidates) return image

  return h.span
    .key(src)
    .class('spotlight-banner spotlight-banner-frame')
    .onMount(RevealSpotlightBanner({ source }))
    .children(
      h.span
        .class('spotlight-banner-preview')
        .attr('aria-hidden', 'true')
        .children(
          imageSource(h, artworkUrl(src, 64))
            .attr('alt', '')
            .attr('width', '64')
            .attr('height', '22')
            .attr('loading', 'eager')
            .attr('decoding', 'async'),
        ),
      image,
    )
}
