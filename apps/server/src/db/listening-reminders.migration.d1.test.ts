import { expect, test } from 'vitest'

import { applyD1Migrations, createMigratedD1Database, d1MigrationFiles } from '@/test/migrate-d1'

test('the listening reminder migration preserves existing fences and rejects invalid hold states', async () => {
  await using resource = await createMigratedD1Database(
    d1MigrationFiles.filter((migration) => migration < '0099'),
  )

  const db = resource.database
  await db.batch([
    db.prepare(`INSERT INTO user (id,name,email,created_at,updated_at)
      VALUES ('owner','Owner','owner@example.test',0,0)`),
    db.prepare(`INSERT INTO music_reminder
      (id,user_id,music_title,artist_name,music_url,reminder_date,command_revision,dispatch_state,status,is_sent,created_at,updated_at)
      VALUES
      ('fenced','owner','Mix','Artist','https://example.test/mix',123,4,'fenced','failed',0,0,22),
      ('sent','owner','Mix','Artist','https://example.test/mix',456,1,'accepted','sent',1,0,25)`),
  ])

  await applyD1Migrations(db, ['0099_listening_reminders.sql'])

  const rows = await db
    .prepare(`SELECT id, reminder_date, command_revision, dispatch_state,
    updated_at, source_client_id, delivery_hold FROM music_reminder ORDER BY id`)
    .all()

  expect(rows.results).toEqual([
    {
      id: 'fenced',
      reminder_date: 123,
      command_revision: 4,
      dispatch_state: 'fenced',
      updated_at: 22,
      source_client_id: null,
      delivery_hold: null,
    },
    {
      id: 'sent',
      reminder_date: 456,
      command_revision: 1,
      dispatch_state: 'accepted',
      updated_at: 25,
      source_client_id: null,
      delivery_hold: null,
    },
  ])

  await expect(
    db
      .prepare(`UPDATE music_reminder
    SET source_client_id='fixture-client', delivery_hold='verify_email'
    WHERE id='fenced'`)
      .run(),
  ).rejects.toThrow('CHECK constraint failed')
  await expect(
    db
      .prepare(`UPDATE music_reminder
    SET source_client_id='fixture-client', dispatch_state='open', status='pending', delivery_hold='unknown'
    WHERE id='fenced'`)
      .run(),
  ).rejects.toThrow('CHECK constraint failed')
})
