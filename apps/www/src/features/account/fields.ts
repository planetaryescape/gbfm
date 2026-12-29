import type { View } from '@effect/ui'
import type { Html } from '@effect/ui/html'

export const HiddenField = <M>(h: Html.H<M>, name: string, value: string) =>
  h.input.attr('type', 'hidden').attr('name', name).attr('value', value)

export const TextField = <M>(
  h: Html.H<M>,
  options: {
    name: string
    label: string
    type?: string
    value?: string
    required?: boolean
    autocomplete?: string
    invalid?: boolean
    focus?: boolean
  },
) =>
  h.label.class('auth-field').children(
    h.span.class('auth-label').children(options.label),
    h.input
      .attr('name', options.name)
      .attr('type', options.type ?? 'text')
      .attr('value', options.value ?? '')
      .attr('autocomplete', options.autocomplete ?? options.name)
      .attr('required', (options.required ?? true) ? '' : undefined)
      .attr('autofocus', options.focus ? '' : undefined)
      .attr('aria-invalid', String(options.invalid ?? false))
      .attr('aria-describedby', options.invalid ? 'auth-error' : undefined),
  )

export const PasswordField = <M>(
  h: Html.H<M>,
  options: {
    visible: boolean
    onToggle: M
    current: boolean
    forgotHref: string
    invalid: boolean
    focus: boolean
  },
) =>
  h.div.class(`auth-field${options.current ? ' auth-field-with-link' : ''}`).children(
    h.label.class('auth-label').attr('for', 'auth-password').children('Password'),
    h.div.class('auth-password-wrap').children(
      h.input
        .attr('id', 'auth-password')
        .attr('name', 'password')
        .attr('type', options.visible ? 'text' : 'password')
        .attr('required', '')
        .attr('minlength', options.current ? '1' : '8')
        .attr('maxlength', options.current ? undefined : '128')
        .attr('autocapitalize', 'off')
        .attr('spellcheck', 'false')
        .attr('autocomplete', options.current ? 'current-password' : 'new-password')
        .attr('aria-invalid', String(options.invalid))
        .attr('aria-describedby', options.invalid ? 'auth-error' : undefined)
        .attr('autofocus', options.focus ? '' : undefined),
      h.button
        .class('auth-reveal')
        .attr('type', 'button')
        .attr('aria-controls', 'auth-password')
        .attr('aria-label', options.visible ? 'Hide password' : 'Show password')
        .on('click', options.onToggle)
        .children(options.visible ? 'Hide' : 'Show'),
    ),
    options.current
      ? h.a.class('auth-subtle-link').attr('href', options.forgotHref).children('Forgot password?')
      : null,
  )

export const StatusMessage = <M>(
  h: Html.H<M>,
  text: string,
  error = false,
  action: View.Content<M> | null = null,
) =>
  h.p
    .class(`auth-status${error ? ' auth-error' : ''}`)
    .attr('role', error ? 'alert' : 'status')
    .children(text, action ? ' ' : null, action)
