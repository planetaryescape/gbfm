import { index, integer, primaryKey, sqliteTable, text } from 'drizzle-orm/sqlite-core'

import { user } from './auth.schema'
import { postsTable } from './post.schema'

export const postViewerGrants = sqliteTable(
  'post_viewer_grants',
  {
    postId: text('post_id')
      .notNull()
      .references(() => postsTable.id, { onDelete: 'cascade' }),
    userId: text('user_id')
      .notNull()
      .references(() => user.id, { onDelete: 'cascade' }),
    grantedByUserId: text('granted_by_user_id').references(() => user.id, { onDelete: 'set null' }),
    grantedAt: integer('granted_at', { mode: 'timestamp_ms' }).notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.postId, table.userId] }),
    index('post_viewer_grants_user_post_idx').on(table.userId, table.postId),
    index('post_viewer_grants_granted_by_idx').on(table.grantedByUserId),
  ],
)
