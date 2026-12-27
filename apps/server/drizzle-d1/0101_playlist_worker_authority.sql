CREATE TABLE playlist_worker_authorities (
  operation_id TEXT PRIMARY KEY NOT NULL REFERENCES playlist_import_statuses(operation_id) ON DELETE CASCADE,
  actor_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  client_id TEXT NOT NULL,
  resource TEXT NOT NULL,
  grant_id TEXT NOT NULL,
  scopes TEXT NOT NULL,
  session_id TEXT,
  created_at INTEGER NOT NULL,
  CHECK (instr(client_id, char(0)) = 0 AND length(client_id) BETWEEN 1 AND 256 AND instr(resource, char(0)) = 0 AND length(resource) BETWEEN 1 AND 2048),
  CHECK (length(grant_id) = 36),
  CHECK (json_valid(scopes) AND json_type(scopes) = 'array' AND length(CAST(scopes AS BLOB)) BETWEEN 2 AND 4096),
  CHECK (session_id IS NULL OR (instr(session_id, char(0)) = 0 AND length(session_id) BETWEEN 1 AND 2048)),
  CHECK (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 9007199254740991)
);
--> statement-breakpoint
CREATE INDEX playlist_worker_authorities_grant_idx ON playlist_worker_authorities(grant_id,client_id,actor_id);
--> statement-breakpoint
CREATE TABLE playlist_import_accepted_intents (
  operation_id TEXT PRIMARY KEY NOT NULL REFERENCES playlist_import_statuses(operation_id) ON DELETE CASCADE,
  mode TEXT NOT NULL CHECK (mode IN ('import','sync')),
  source_key TEXT NOT NULL CHECK (instr(source_key, char(0)) = 0 AND length(source_key) BETWEEN 1 AND 300 AND source_key NOT GLOB '*[^A-Za-z0-9:_-]*'),
  target_playlist_id TEXT,
  target_revision INTEGER,
  item_limit INTEGER NOT NULL CHECK (typeof(item_limit) = 'integer' AND item_limit BETWEEN 1 AND 500),
  page_limit INTEGER NOT NULL CHECK (typeof(page_limit) = 'integer' AND page_limit BETWEEN 1 AND 50),
  overwrite_policy TEXT NOT NULL CHECK (overwrite_policy IN ('preserve','replace_members','refresh_links')),
  initial_cursor_offset INTEGER NOT NULL CHECK (typeof(initial_cursor_offset) = 'integer' AND initial_cursor_offset BETWEEN 0 AND 100000),
  created_at INTEGER NOT NULL CHECK (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 9007199254740991),
  CHECK ((target_playlist_id IS NULL AND target_revision IS NULL) OR (target_playlist_id IS NOT NULL AND instr(target_playlist_id, char(0)) = 0 AND length(target_playlist_id) BETWEEN 1 AND 200 AND target_revision IS NOT NULL AND typeof(target_revision) = 'integer' AND target_revision BETWEEN 0 AND 9007199254740991)),
  CHECK ((mode = 'sync' AND target_playlist_id IS NOT NULL AND overwrite_policy = 'refresh_links') OR (mode = 'import' AND overwrite_policy IN ('preserve','replace_members')))
);
--> statement-breakpoint
CREATE TRIGGER playlist_import_accepted_intents_immutable BEFORE UPDATE ON playlist_import_accepted_intents BEGIN
  SELECT RAISE(ABORT, 'playlist_import_accepted_intent_immutable');
END;
--> statement-breakpoint
CREATE TABLE playlist_import_item_intents (
  operation_id TEXT NOT NULL REFERENCES mcp_operations(id) ON DELETE CASCADE,
  item_index INTEGER NOT NULL,
  intent_hash TEXT NOT NULL,
  child_request_id TEXT NOT NULL,
  source_key TEXT NOT NULL,
  mode TEXT NOT NULL CHECK (mode IN ('import','refresh','enrich')),
  target_entity_id TEXT,
  target_revision INTEGER,
  overwrite_fields TEXT NOT NULL CHECK (overwrite_fields IN ('[]','["title"]')),
  state TEXT NOT NULL CHECK (state IN ('pending','completed','failed')),
  entity_id TEXT,
  failure_code TEXT CHECK (failure_code IS NULL OR failure_code IN ('provider_unavailable','source_changed','authority_denied','target_changed','status_unavailable','interrupted')),
  child_attempt_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  PRIMARY KEY (operation_id, item_index),
  CHECK (typeof(item_index) = 'integer' AND item_index BETWEEN 0 AND 9007199254740991),
  CHECK (length(intent_hash) = 64 AND intent_hash NOT GLOB '*[^0-9a-f]*'),
  CHECK (length(child_request_id) = 36),
  CHECK (instr(source_key, char(0)) = 0 AND length(source_key) BETWEEN 1 AND 300 AND source_key NOT GLOB '*[^A-Za-z0-9:_-]*'),
  CHECK ((target_entity_id IS NULL AND target_revision IS NULL) OR (target_entity_id IS NOT NULL AND instr(target_entity_id, char(0)) = 0 AND length(target_entity_id) BETWEEN 1 AND 200 AND target_revision IS NOT NULL AND typeof(target_revision) = 'integer' AND target_revision BETWEEN 0 AND 9007199254740991)),
  CHECK ((child_attempt_id IS NULL AND state = 'pending') OR (child_attempt_id IS NOT NULL AND length(child_attempt_id) = 36 AND state IN ('completed','failed'))),
  CHECK ((state = 'pending' AND entity_id IS NULL AND failure_code IS NULL) OR (state = 'completed' AND entity_id IS NOT NULL AND length(entity_id) BETWEEN 1 AND 200 AND failure_code IS NULL) OR (state = 'failed' AND entity_id IS NULL AND failure_code IS NOT NULL)),
  CHECK (typeof(created_at) = 'integer' AND created_at BETWEEN 0 AND 9007199254740991 AND typeof(updated_at) = 'integer' AND updated_at BETWEEN created_at AND 9007199254740991)
);
--> statement-breakpoint
CREATE INDEX playlist_import_item_intents_operation_idx ON playlist_import_item_intents(operation_id,state,item_index);
--> statement-breakpoint
ALTER TABLE playlist_import_statuses ADD COLUMN provider_snapshot_version TEXT
  CHECK (provider_snapshot_version IS NULL OR (instr(provider_snapshot_version, char(0)) = 0 AND length(provider_snapshot_version) BETWEEN 1 AND 2048));
--> statement-breakpoint
ALTER TABLE playlist_import_statuses ADD COLUMN provider_cursor_position INTEGER
  CHECK (provider_cursor_position IS NULL OR (typeof(provider_cursor_position) = 'integer' AND provider_cursor_position BETWEEN 0 AND 100000 AND provider_snapshot_version IS NOT NULL));
