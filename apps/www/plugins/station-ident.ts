import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'

import type { Plugin } from 'vite'

export const stationIdent = (): Plugin => {
  const source = readFileSync(new URL('../public/wordmark.svg', import.meta.url), 'utf8')
  const grooves = ['#e2543a', '#c94b3f', '#ad4344', '#903c48', '#73354c', '#53304f', '#1f2a52']
    .map(
      (ink, index) =>
        `g:first-of-type path:nth-child(${index + 1}){fill:${ink};animation-delay:${-index * 85}ms}`,
    )
    .join('')
  const svg = source.replace('200 262 442 71', '200 117 442 361').replace(
    '</svg>',
    `<style>
    svg{background:#e4ecf6;color:#1f2a52}
    ${grooves}
    g:first-of-type path{opacity:.7}
    @media (prefers-color-scheme:dark){
      svg{background:#16415a;color:#f6f1e7}
      g:first-of-type path:nth-child(n){fill:#ff987a}
      g:first-of-type path:nth-child(n+4){fill:#ffccb0}
      g:first-of-type path:last-child{fill:currentColor}
    }
    @media (prefers-reduced-motion:no-preference){
      @keyframes signal{0%,55%,100%{opacity:.36}18%{opacity:1}}
      g:first-of-type path{animation-name:signal;animation-duration:1.5s;animation-iteration-count:infinite}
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
