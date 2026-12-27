import { createHash } from 'node:crypto'
import { readFileSync, realpathSync } from 'node:fs'
import { dirname, isAbsolute, relative, resolve } from 'node:path'

import { parseCase } from './schema'

export function loadCase(path: string) {
  const casePath = realpathSync(path)
  const root = dirname(casePath)
  const raw: unknown = JSON.parse(readFileSync(casePath, 'utf8'))
  const definition = parseCase(raw)

  const context = definition.context.map((entry) => {
    if (entry.status === 'missing') return entry
    const file = realpathSync(resolve(root, entry.file))
    const fromRoot = relative(root, file)

    if (isAbsolute(fromRoot) || fromRoot === '..' || fromRoot.startsWith('../')) {
      throw new Error('Context file must remain inside the case directory')
    }

    const text = readFileSync(file, 'utf8')
    const digest = createHash('sha256').update(text).digest('hex')

    return { ...entry, text, digest }
  })

  for (const kind of ['prompt', 'skill', 'AGENTS', 'CLAUDE', 'tools']) {
    if (!context.some((entry) => entry.kind === kind)) {
      throw new Error(`Context requires an available or explicit missing entry for ${kind}`)
    }
  }

  if (
    definition.contextCompleteness === 'complete' &&
    context.some((entry) => entry.status === 'missing')
  ) {
    throw new Error('Complete context cannot contain missing entries')
  }

  const contextDigest = createHash('sha256')
    .update(JSON.stringify({ definition, context }))
    .digest('hex')

  return { definition, context, contextDigest }
}

export type LoadedCase = ReturnType<typeof loadCase>
