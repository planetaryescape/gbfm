import type { RichContentDocument } from '@gbfm/rich-content/schema'
import { sql, type InferInsertModel, type InferSelectModel, relations } from 'drizzle-orm'
import { check, index, integer, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { musicLabelsTable } from './music-entity.schema'
import { defaultContentFields } from './util'

export const releasesTable = sqliteTable(
  'releases',
  {
    ...defaultContentFields,
    labelId: text()
      .notNull()
      .references(() => musicLabelsTable.id),
    releaseDate: integer({ mode: 'timestamp_ms' }),
    streamingLinks: text({ mode: 'json' }).$type<Array<{ platform: string; url: string }>>(),
    revision: integer().notNull().default(0),
    lastOperationId: text('last_operation_id'),
  },
  (table) => [
    index('releases_slug_idx').on(table.slug),
    check(
      'releases_revision_check',
      sql`typeof(${table.revision}) = 'integer' AND ${table.revision} BETWEEN 0 AND 9007199254740991`,
    ),
    check(
      'releases_operation_check',
      sql`${table.lastOperationId} IS NULL OR length(${table.lastOperationId}) = 36`,
    ),
  ],
)

export type SelectRelease = InferSelectModel<typeof releasesTable> & { tags: Array<string> | null }

export type InsertRelease = InferInsertModel<typeof releasesTable> & { tags?: Array<string> }

export type SelectMdxCompiledRelease = SelectRelease & {
  compiledContent: string
  richContent: RichContentDocument
}

export const releasesRelations = relations(releasesTable, ({ one }) => ({
  label: one(musicLabelsTable, {
    fields: [releasesTable.labelId],
    references: [musicLabelsTable.id],
  }),
}))
