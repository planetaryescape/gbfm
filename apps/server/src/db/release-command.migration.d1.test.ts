import { eq } from 'drizzle-orm'
import { drizzle } from 'drizzle-orm/d1'
import { expect, test } from 'vitest'

import { applyD1Migrations, createMigratedD1Database, d1MigrationFiles } from '@/test/migrate-d1'

import { releasesTable } from './release.schema'

test('release revision migration preserves populated rows and enforces revision and operation checks', async () => {
  await using resource = await createMigratedD1Database(
    d1MigrationFiles.filter((name) => name < '0100'),
  )

  const d1 = resource.database
  await d1
    .prepare(
      "INSERT INTO music_labels(id,name,slug,content,created_at,updated_at) VALUES('label','Label','label','',0,0)",
    )
    .run()
  await d1
    .prepare(
      "INSERT INTO releases(id,title,slug,content,labelId,createdAt,updatedAt) VALUES('release','Release','release','Body','label',1,2)",
    )
    .run()

  await applyD1Migrations(d1, ['0100_release_command_revisions.sql'])
  const db = drizzle(d1)

  expect(await db.select().from(releasesTable)).toMatchObject([
    {
      id: 'release',
      slug: 'release',
      content: 'Body',
      labelId: 'label',
      revision: 0,
      lastOperationId: null,
    },
  ])

  for (const revision of [-1, 1.5, 9007199254740992]) {
    await expect(
      d1.prepare('UPDATE releases SET revision=?').bind(revision).run(),
    ).rejects.toThrow()
  }

  await d1.prepare('UPDATE releases SET revision=9007199254740991').run()
  await expect(d1.prepare('UPDATE releases SET revision=revision+1').run()).rejects.toThrow()
  await expect(d1.prepare("UPDATE releases SET last_operation_id='bad'").run()).rejects.toThrow()
  await d1
    .prepare('UPDATE releases SET revision=1,last_operation_id=?')
    .bind('12345678-1234-4234-8234-123456789012')
    .run()

  await db.insert(releasesTable).values({
    id: 'fresh',
    title: 'Fresh',
    slug: 'fresh',
    content: '',
    labelId: 'label',
  })

  expect(await db.select().from(releasesTable).where(eq(releasesTable.id, 'fresh'))).toMatchObject([
    { revision: 0, lastOperationId: null },
  ])
})
