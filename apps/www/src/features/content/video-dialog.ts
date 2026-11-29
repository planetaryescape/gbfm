import { Dialog } from '@effect/ui-kit/Dialog'
import type { Html } from '@effect/ui/html'

import { iconPaths, pixelIcon } from '../../ui/icons'
import type { Video } from '../../video'

export const VideoDialog = <M>(h: Html.H<M>, video: Video | null, onClose: () => M) =>
  Dialog(h, {
    props: { open: video !== null },
    onEmit: {
      RequestedClose: onClose,
      RequestedOpen: () => undefined,
      Settled: () => undefined,
    },
    view: (dialog) =>
      dialog.portal(h.dialog)?.children(
        dialog.backdrop(h.div)?.class('video-dialog-backdrop'),
        dialog
          .popup(h.div)
          .class('video-dialog-panel')
          .on(
            'keydown',
            ({ key, composing }) => (key === 'Escape' && !composing ? onClose() : undefined),
            { preventDefault: true },
          )
          .children(
            h.header.class('video-dialog-foot').children(
              dialog
                .title(h.h2)
                .class('video-dialog-title')
                .children(video?.title ?? 'Video'),
              video &&
                h.a
                  .class('video-dialog-link')
                  .attr('href', video.canonicalUrl)
                  .attr('target', '_blank')
                  .attr('rel', 'noopener noreferrer')
                  .children('Open original video'),
              dialog
                .initialFocus(dialog.close(h.button))
                .class('video-dialog-close')
                .attr('aria-label', 'Close video')
                .children(pixelIcon(h, iconPaths.close, 'h-5 w-5')),
            ),
            video &&
              h.div
                .class('video-dialog-frame')
                .children(
                  h.iframe
                    .attr('src', video.embedUrl)
                    .attr('title', video.title)
                    .attr('allow', 'autoplay; encrypted-media; picture-in-picture')
                    .attr('allowfullscreen', ''),
                ),
            dialog
              .description(h.p)
              .class('px-3 py-2 text-xs text-muted-foreground')
              .children('If the player has keyboard focus, use Close to return to the article.'),
          ),
      ) ?? h.text(''),
  })
