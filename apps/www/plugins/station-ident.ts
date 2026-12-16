import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import type { Plugin } from 'vite'

export const stationIdent = (): Plugin => {
  const source = readFileSync(new URL('../public/wordmark.svg', import.meta.url), 'utf8')
  const grooves = Array.from(
    { length: 7 },
    (_, index) => `g:first-of-type path:nth-child(${index + 1}){animation-delay:${-index * 85}ms}`,
  ).join('')
  const svg = source.replace('200 262 442 71', '200 117 442 361').replace(
    '</svg>',
    `<style>
    g:first-of-type path{opacity:.24}
    @media (prefers-reduced-motion:no-preference){
      @keyframes signal{0%,55%,100%{opacity:.18}18%{opacity:.88}}
      g:first-of-type path{animation:signal 1.5s ease-in-out infinite}
      ${grooves}
    }
  </style></svg>`,
  )
  const hash = createHash('sha256').update(svg).digest('hex').slice(0, 16)
  const fileName = `assets/station-${hash}.svg`

  return {
    name: 'gbfm-station-ident',
    config: () => ({ define: { 'import.meta.env.GBFM_IDENT': JSON.stringify(`/${fileName}`) } }),
    configureServer(server) {
      server.middlewares.use(`/${fileName}`, (_, response) => {
        response.setHeader('Content-Type', 'image/svg+xml')
        response.setHeader('Cache-Control', 'public, max-age=31536000, immutable')
        response.end(svg)
      })
    },
    generateBundle() {
      if (this.environment.name === 'client')
        this.emitFile({ type: 'asset', fileName, source: svg })
    },
  }
}
