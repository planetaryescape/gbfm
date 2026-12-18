import type { D1Database } from '@cloudflare/workers-types'

export const seedMigrationUser = (db: D1Database, id: 'actor' | 'other' = 'actor') =>
  db
    .prepare('INSERT INTO user (id, name, email, created_at, updated_at) VALUES (?, ?, ?, 0, 0)')
    .bind(id, id === 'actor' ? 'Actor' : 'Other', `${id}@example.test`)
    .run()
