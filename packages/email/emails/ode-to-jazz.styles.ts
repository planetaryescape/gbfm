import type { CSSProperties } from 'react'

import { emailTheme } from './theme'

export const styles = {
  body: {
    backgroundColor: emailTheme.colors.mono.page,
    color: emailTheme.colors.mono.textPrimary,
    fontFamily: emailTheme.typography.sans,
    margin: '0',
    padding: '24px 12px',
  },
  container: {
    backgroundColor: '#ffffff',
    border: `1px solid ${emailTheme.colors.mono.border}`,
    borderRadius: emailTheme.radius.lg,
    margin: '0 auto',
    maxWidth: '600px',
    overflow: 'hidden',
  },
  masthead: {
    backgroundColor: emailTheme.colors.brand.header,
    borderTop: '4px solid #7dd3fc',
    padding: '30px 28px 32px',
  },
  logo: { border: '0', display: 'block', height: 'auto', maxWidth: '100%' },
  heading: {
    color: '#ffffff',
    fontSize: '34px',
    fontWeight: '700',
    letterSpacing: '-0.5px',
    lineHeight: '40px',
    margin: '14px 0 0',
  },
  content: { padding: '32px 28px 16px' },
  greeting: {
    color: emailTheme.colors.mono.textPrimary,
    fontSize: '20px',
    fontWeight: '600',
    lineHeight: '28px',
    margin: '0 0 24px',
  },
  paragraph: {
    color: emailTheme.colors.mono.textPrimary,
    fontSize: '16px',
    lineHeight: '26px',
    margin: '0 0 20px',
  },
  inlineLink: {
    color: emailTheme.colors.mono.textPrimary,
    textDecoration: 'underline',
    textUnderlineOffset: '3px',
  },
  button: {
    backgroundColor: '#7dd3fc',
    border: '1px solid #111827',
    borderRadius: emailTheme.radius.md,
    color: '#111827',
    fontSize: '16px',
    fontWeight: '700',
    margin: '4px 0 28px',
    padding: '14px 22px',
    textDecoration: 'none',
  },
  feedback: {
    backgroundColor: '#f0f9ff',
    borderLeft: '4px solid #7dd3fc',
    margin: '0 0 24px',
    padding: '20px',
  },
  feedbackText: {
    color: '#111827',
    fontSize: '16px',
    lineHeight: '26px',
    margin: '0',
  },
  signature: { fontSize: '16px', lineHeight: '26px', margin: '28px 0 12px' },
  footer: {
    backgroundColor: emailTheme.colors.brand.header,
    borderBottom: '4px solid #7dd3fc',
    padding: '24px 28px',
  },
  footerText: { color: '#bae6fd', fontSize: '12px', margin: '0' },
  footerLink: { color: '#bae6fd', textDecoration: 'underline' },
} satisfies Record<string, CSSProperties>
