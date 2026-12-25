import source from '../../../public/wordmark.svg?raw'

const inner = source
  .replace(/^<svg[^>]*>/, '')
  .replace(/<\/svg>\s*$/, '')
  .replace(/ class="opacity-30[^"]*"/, ' opacity="0.3"')
  .replace(/ class="[^"]*"/g, '')

export const brandDefs = `<svg width="0" height="0" style="position:absolute;overflow:hidden" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><defs><g id="gbfm-brand-artwork">${inner}</g></defs></svg>`

const useBrand = (viewBox: string, className: string) =>
  `<svg class="${className}" viewBox="${viewBox}" fill="none" aria-hidden="true" xmlns="http://www.w3.org/2000/svg"><use href="#gbfm-brand-artwork"/></svg>`

export const brandWordmark = useBrand('200 262 442 71', 'wordmark')

export const brandMark = useBrand('200 117 442 361', 'mark')
