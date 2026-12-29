import type { Html } from '@effect/ui/html'

export const AuthShell = <M>(h: Html.H<M>) => h.section.class('auth-page')
