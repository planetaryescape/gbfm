import type { CanvasProse } from './contracts'

type Attributes = Readonly<Record<string, string | boolean>>

export const element = <K extends keyof HTMLElementTagNameMap>(
  document: Document,
  tag: K,
  attributes: Attributes = {},
  ...children: ReadonlyArray<Node | string>
): HTMLElementTagNameMap[K] => {
  const node = document.createElement(tag)

  for (const [name, value] of Object.entries(attributes)) {
    if (value === true) node.setAttribute(name, '')
    else if (value !== false) node.setAttribute(name, value)
  }

  node.append(...children)

  return node
}

export const prose = (document: Document, body: CanvasProse) =>
  element(
    document,
    'p',
    {},
    ...(Array.isArray(body) ? body : [body]).map((piece) =>
      piece instanceof Object
        ? element(
            document,
            'a',
            { href: piece.href, target: '_blank', rel: 'noopener noreferrer' },
            piece.text,
          )
        : piece,
    ),
  )
