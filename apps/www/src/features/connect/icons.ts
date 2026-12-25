import { clientLogoScript } from '../../domain/auth/client-logo'
import { glyphMarkup } from '../../ui/icons'
import { brandMark } from './brand'

export const icons = {
  eye: glyphMarkup('eye', 'icon'),
  edit: glyphMarkup('edit', 'icon'),
  upload: glyphMarkup('upload', 'icon'),
  sparkles: glyphMarkup('sparkles', 'icon'),
  refresh: glyphMarkup('refresh', 'icon'),
  lock: glyphMarkup('lock', 'icon'),
  monitor: glyphMarkup('monitor', 'icon'),
  globe: glyphMarkup('globe', 'icon'),
  user: glyphMarkup('user', 'icon'),
  link: glyphMarkup('link', 'icon'),
  alert: glyphMarkup('warning', 'icon'),
} as const

export const connectionPair = (appInitial: string, escapedLogoUrl?: string) =>
  `<div class="pair" aria-hidden="true"><span class="tile">${brandMark}</span><span class="pair-link">${icons.link}</span><span class="tile app${escapedLogoUrl ? ' app-logo' : ''}"><span data-client-initial>${appInitial}</span>${escapedLogoUrl ? `<img data-client-logo src="${escapedLogoUrl}" alt="" width="32" height="32" referrerpolicy="no-referrer" decoding="async" hidden>` : ''}</span></div>${escapedLogoUrl ? `<script>${clientLogoScript}</script>` : ''}`
