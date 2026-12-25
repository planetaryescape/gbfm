import { mkdirSync, readFileSync, statSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import { RichContentDocument } from '@gbfm/rich-content/schema'
import { parseRichContent } from '@gbfm/rich-content/source'
import { Schema } from 'effect'
import type { Plugin } from 'vite'

const ChangelogCacheEntrySchema = Schema.Struct({
  mtimeMs: Schema.Number,
  size: Schema.Number,
  moduleCode: Schema.String,
})

type ChangelogCacheEntry = typeof ChangelogCacheEntrySchema.Type

const decodeCacheEntry = Schema.decodeUnknownSync(Schema.fromJsonString(ChangelogCacheEntrySchema))

let memoryCache: ChangelogCacheEntry | undefined

const cacheFilePath = fileURLToPath(
  new URL('../../../node_modules/.cache/gbfm-repo-changelog.json', import.meta.url),
)

const readDiskCache = (mtimeMs: number, size: number): string | undefined => {
  try {
    const parsed = decodeCacheEntry(readFileSync(cacheFilePath, 'utf8'))

    if (parsed.mtimeMs === mtimeMs && parsed.size === size) {
      return parsed.moduleCode
    }
  } catch {
    return undefined
  }

  return undefined
}

const writeDiskCache = (entry: ChangelogCacheEntry) => {
  try {
    mkdirSync(path.dirname(cacheFilePath), { recursive: true })
    writeFileSync(cacheFilePath, JSON.stringify(entry))
  } catch {
    // Cache persistence is best-effort (e.g. read-only CI environments).
  }
}

export function repoChangelogPlugin(): Plugin {
  return {
    name: 'repo-changelog',
    resolveId(id) {
      return id === 'virtual:repo-changelog' ? id : null
    },
    load(id) {
      if (id !== 'virtual:repo-changelog') {
        return null
      }

      const changelogPath = fileURLToPath(new URL('../../../CHANGELOG.md', import.meta.url))

      this.addWatchFile(changelogPath)

      const stats = statSync(changelogPath)

      if (memoryCache && memoryCache.mtimeMs === stats.mtimeMs && memoryCache.size === stats.size) {
        return memoryCache.moduleCode
      }

      const diskHit = readDiskCache(stats.mtimeMs, stats.size)

      if (diskHit !== undefined) {
        memoryCache = { mtimeMs: stats.mtimeMs, size: stats.size, moduleCode: diskHit }

        return diskHit
      }

      const parsed = parseRichContent(readFileSync(changelogPath, 'utf8'), {
        sourceBytes: 1024 * 1024,
        blocks: 10_000,
      })

      if (parsed.diagnostics.length > 0)
        throw new Error(
          `CHANGELOG.md contains unsupported rich content: ${parsed.diagnostics.map((diagnostic) => diagnostic.message).join('; ')}`,
        )

      const document = Schema.decodeUnknownSync(RichContentDocument)(parsed.document)
      const moduleCode = `export default ${JSON.stringify(document)}`

      memoryCache = { mtimeMs: stats.mtimeMs, size: stats.size, moduleCode }
      writeDiskCache(memoryCache)

      return moduleCode
    },
  }
}
