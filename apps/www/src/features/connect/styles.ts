import { brandDark, brandLight, controlMetrics, dark, light, radii } from '@gbfm/theme'

const lightVariables = `
  color-scheme: light;
  --background: ${light.background};
  --foreground: ${light.foreground};
  --card: ${light.card};
  --card-foreground: ${light.cardForeground};
  --primary: ${light.primary};
  --primary-foreground: ${light.primaryForeground};
  --secondary: ${light.secondary};
  --secondary-foreground: ${light.secondaryForeground};
  --muted: ${light.muted};
  --muted-foreground: ${light.mutedForeground};
  --highlight: ${light.highlight};
  --highlight-foreground: ${light.highlightForeground};
  --border: ${light.border};
  --input: ${light.input};
  --ring: ${light.ring};
  --destructive: ${light.destructive};
  --destructive-foreground: ${light.destructiveForeground};
  --error: ${light.destructive};
  --warning: ${light.warning};
  --highlight-rgb: ${brandLight.highlightRgb};
  --panel-shadow: 0 14px 36px rgba(15, 23, 42, 0.08);
`

const darkVariables = `
  color-scheme: dark;
  --background: ${dark.background};
  --foreground: ${dark.foreground};
  --card: ${dark.card};
  --card-foreground: ${dark.cardForeground};
  --primary: ${dark.primary};
  --primary-foreground: ${dark.primaryForeground};
  --secondary: ${dark.secondary};
  --secondary-foreground: ${dark.secondaryForeground};
  --muted: ${dark.muted};
  --muted-foreground: ${dark.mutedForeground};
  --highlight: ${dark.highlight};
  --highlight-foreground: ${dark.highlightForeground};
  --border: ${dark.border};
  --input: ${dark.input};
  --ring: ${dark.ring};
  --destructive: ${dark.destructive};
  --destructive-foreground: ${dark.destructiveForeground};
  --error: ${brandDark.error};
  --warning: ${dark.warning};
  --highlight-rgb: ${brandDark.highlightRgb};
  --panel-shadow: 0 22px 54px rgba(0, 0, 0, 0.36);
`

export const connectionStyles = `
@font-face {
  font-family: 'JetBrainsMono';
  src: url('/fonts/JetBrainsMono-SemiBold-latin.woff2') format('woff2');
  font-weight: 600;
  font-display: swap;
}
@font-face {
  font-family: 'JetBrainsMono';
  src: url('/fonts/JetBrainsMono-Bold-latin.woff2') format('woff2');
  font-weight: 700;
  font-display: swap;
}
@font-face {
  font-family: 'JetBrainsMono';
  src: url('/fonts/JetBrainsMono-ExtraBold-latin.woff2') format('woff2');
  font-weight: 800;
  font-display: swap;
}
:root,
html[data-theme='light'] {
${lightVariables}
  --radius-control: ${radii.control}px;
  --radius-surface: ${radii.surface}px;
  --control-height: ${controlMetrics.height}px;
  --control-padding-inline: ${controlMetrics.paddingInline}px;
  --control-gap: ${controlMetrics.gap}px;
}
@media (prefers-color-scheme: dark) {
  :root:not([data-theme='light']) {
${darkVariables}
  }
}
html[data-theme='dark'] {
${darkVariables}
}
*, *::before, *::after { box-sizing: border-box; }
html { background: var(--background); }
body {
  margin: 0;
  min-height: 100dvh;
  background:
    radial-gradient(circle at 50% 0%, rgba(var(--highlight-rgb), 0.14), transparent 56%),
    var(--background);
  color: var(--foreground);
  font: 600 14px/1.55 'JetBrainsMono', ui-monospace, monospace;
  -webkit-font-smoothing: antialiased;
}
.connect-page {
  position: relative;
  isolation: isolate;
  min-height: 100dvh;
  display: grid;
  place-items: center;
  padding: clamp(1rem, 5vh, 3rem) 1rem;
  overflow-x: clip;
}
.connect-backdrop {
  position: fixed;
  inset: 0;
  z-index: -1;
  display: grid;
  place-items: end center;
  padding-bottom: 2rem;
  color: var(--foreground);
  opacity: 0.055;
  pointer-events: none;
}
.connect-backdrop svg { width: min(72vw, 22rem); height: auto; }
main.connect-panel {
  width: min(100%, 33rem);
  display: grid;
  gap: 1.25rem;
  padding: 1.75rem 1.75rem 1.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-surface);
  background: var(--card);
  color: var(--card-foreground);
  box-shadow: var(--panel-shadow);
}
header.connect-header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-bottom: 1rem;
  border-bottom: 1px solid var(--border);
}
.brand { display: inline-flex; align-items: center; color: var(--card-foreground); text-decoration: none; }
.wordmark { height: 20px; width: auto; }
.eyebrow {
  margin: 0;
  padding: 0.25rem 0.5rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--secondary);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 700;
  letter-spacing: 0.08em;
  text-transform: uppercase;
  white-space: nowrap;
}
.pair { display: flex; align-items: center; gap: 0.625rem; color: var(--muted-foreground); }
.pair-link {
  display: inline-grid;
  place-items: center;
  width: 28px;
  height: 28px;
  border-radius: var(--radius-control);
  background: var(--secondary);
  color: var(--muted-foreground);
}
.tile {
  display: grid;
  place-items: center;
  width: 48px;
  height: 48px;
  border: 1px solid var(--border);
  border-radius: var(--radius-surface);
  background: var(--secondary);
  color: var(--card-foreground);
}
.tile svg { width: 34px; height: auto; }
.tile.app {
  font-size: 20px;
  font-weight: 800;
  background: var(--highlight);
  border-color: var(--highlight);
  color: var(--highlight-foreground);
}
.tile.app-logo {
  background: var(--background);
  border-color: var(--border);
  color: var(--card-foreground);
}
.tile.app-logo img { width: 28px; height: 28px; object-fit: contain; }
.icon { width: 16px; height: 16px; flex: none; }
.title-group { display: grid; gap: 0.5rem; }
h1 {
  margin: 0;
  font-size: clamp(1.35rem, 4vw, 1.65rem);
  font-weight: 800;
  line-height: 1.2;
  letter-spacing: -0.025em;
  color: var(--card-foreground);
  overflow-wrap: anywhere;
}
h2 {
  margin: 0;
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.07em;
  text-transform: uppercase;
  color: var(--muted-foreground);
}
p { margin: 0; }
.subtitle { font-size: 0.85rem; line-height: 1.5; color: var(--muted-foreground); }
.muted, small { color: var(--muted-foreground); }
a { color: var(--highlight); text-underline-offset: 4px; }
a:hover { color: var(--card-foreground); }
.account {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem 1rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-surface);
  background: var(--secondary);
}
.account p { margin: 0; }
.identity {
  display: flex;
  align-items: flex-start;
  gap: 0.625rem;
  font-size: 0.825rem;
  line-height: 1.45;
  overflow-wrap: anywhere;
}
.identity .icon { margin-top: 2px; color: var(--muted-foreground); }
.account-name { color: var(--card-foreground); font-weight: 700; }
.permissions {
  display: grid;
  gap: 0.875rem;
  padding: 1rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-surface);
  background: color-mix(in srgb, var(--background) 35%, var(--card));
}
.section-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
}
.scope-count {
  padding: 0.125rem 0.45rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--card);
  color: var(--muted-foreground);
  font-size: 11px;
  font-weight: 700;
}
ul.scope-list {
  list-style: none;
  margin: 0;
  padding: 0;
  display: grid;
  gap: 0;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--card);
  overflow: hidden;
}
ul.scope-list li {
  display: flex;
  align-items: flex-start;
  gap: 0.625rem;
  padding: 0.625rem 0.75rem;
  font-size: 0.825rem;
  line-height: 1.45;
  color: var(--card-foreground);
}
ul.scope-list li + li { border-top: 1px solid color-mix(in srgb, var(--border) 70%, transparent); }
ul.scope-list li .icon { margin-top: 2px; color: var(--highlight); }
ul.scope-list li.scope-write .icon { color: var(--warning); }
ul.scope-list li.scope-destructive .icon { color: var(--error); }
.meta-stack {
  display: grid;
  gap: 0.5rem;
  padding-top: 0.75rem;
  border-top: 1px solid color-mix(in srgb, var(--border) 75%, transparent);
}
.row {
  display: flex;
  align-items: flex-start;
  gap: 0.625rem;
  font-size: 0.8rem;
  line-height: 1.45;
}
.row .icon { margin-top: 2px; color: var(--muted-foreground); }
.destination { overflow-wrap: anywhere; color: var(--card-foreground); }
.destination strong { color: var(--card-foreground); font-weight: 700; }
.status {
  display: inline-grid;
  place-items: center;
  width: 44px;
  height: 44px;
  border: 1px solid color-mix(in srgb, var(--error) 45%, var(--border));
  border-radius: var(--radius-surface);
  background: color-mix(in srgb, var(--destructive) 16%, transparent);
  color: var(--error);
}
.status .icon { width: 22px; height: 22px; }
.fields { display: grid; gap: 1rem; }
.field { display: grid; gap: 0.45rem; }
label { display: block; margin: 0; font-size: 0.8rem; font-weight: 700; color: var(--card-foreground); }
input:not([type=hidden]) {
  width: 100%;
  min-height: var(--control-height);
  padding: 0.65rem 0.75rem;
  border: 1px solid var(--input);
  border-radius: var(--radius-control);
  background: var(--background);
  color: var(--card-foreground);
  font: 600 14px/1.4 'JetBrainsMono', ui-monospace, monospace;
  transition: border-color 150ms ease-out;
}
input:not([type=hidden]):autofill {
  box-shadow: inset 0 0 0 100px var(--background);
  -webkit-text-fill-color: var(--card-foreground);
  caret-color: var(--card-foreground);
}
input:not([type=hidden]):hover { border-color: var(--muted-foreground); }
input:not([type=hidden]):focus-visible { border-color: var(--highlight); outline: 3px solid var(--ring); outline-offset: 2px; }
.actions { display: flex; flex-wrap: wrap; gap: 0.75rem; }
button, .button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: var(--control-gap);
  min-height: var(--control-height);
  padding: 0 var(--control-padding-inline);
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--secondary);
  color: var(--card-foreground);
  font: 600 14px/1 'JetBrainsMono', ui-monospace, monospace;
  text-decoration: none;
  cursor: pointer;
  transition: background-color 150ms ease-out, border-color 150ms ease-out, filter 150ms ease-out, color 150ms ease-out;
}
button:hover, .button:hover {
  border-color: color-mix(in srgb, var(--card-foreground) 38%, var(--border));
  background: var(--muted);
  color: var(--card-foreground);
}
button.primary, .button.primary {
  flex: 1 1 auto;
  border-color: var(--highlight);
  background: var(--highlight);
  color: var(--highlight-foreground);
  font-weight: 700;
}
button.primary:hover, .button.primary:hover {
  border-color: var(--highlight);
  background: var(--highlight);
  color: var(--highlight-foreground);
  filter: brightness(1.07);
}
button.primary:active, .button.primary:active { filter: brightness(0.95); }
button.quiet {
  min-height: 0;
  padding: 0.25rem 0;
  border: 0;
  background: transparent;
  color: var(--muted-foreground);
  font-size: 0.78rem;
  text-decoration: underline;
  text-underline-offset: 4px;
}
button.quiet:hover { background: transparent; color: var(--card-foreground); }
a:focus-visible, button:focus-visible, .button:focus-visible {
  outline: 3px solid var(--ring);
  outline-offset: 2px;
}
.error {
  padding: 0.75rem 0.875rem;
  border-left: 3px solid var(--error);
  border-radius: 0 var(--radius-control) var(--radius-control) 0;
  background: color-mix(in srgb, var(--destructive) 18%, transparent);
  color: var(--card-foreground);
  font-size: 0.825rem;
  line-height: 1.5;
}
.links {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.75rem;
  padding-top: 1rem;
  border-top: 1px solid var(--border);
  font-size: 0.8rem;
}
.links a { color: var(--muted-foreground); }
.links a:hover { color: var(--card-foreground); }
.policy-grid { display: grid; gap: 0.875rem; }
.policy-block {
  display: grid;
  gap: 0.35rem;
  padding: 0.75rem 0.875rem;
  border: 1px solid var(--border);
  border-radius: var(--radius-control);
  background: var(--secondary);
}
.policy-block p { font-size: 0.8rem; overflow-wrap: anywhere; color: var(--card-foreground); }
.policy-block.blocked {
  border-color: color-mix(in srgb, var(--error) 45%, var(--border));
  background: color-mix(in srgb, var(--destructive) 12%, var(--secondary));
}
.connect-footer {
  padding-top: 1rem;
  border-top: 1px solid var(--border);
}
small { display: block; font-size: 12px; line-height: 1.55; }
small a { color: var(--card-foreground); }
@media (max-width: 30rem) {
  main.connect-panel { padding: 1.35rem 1.15rem 1.25rem; gap: 1rem; }
  .actions { flex-direction: column; }
  .actions button, .actions .button { width: 100%; }
}
`
