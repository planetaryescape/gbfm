ALTER TABLE "user" ADD COLUMN signup_origin TEXT NOT NULL DEFAULT 'standard'
  CHECK (signup_origin IN ('standard', 'listening_reminder'));
--> statement-breakpoint
CREATE UNIQUE INDEX oauth_client_listening_room_ref_idx ON oauth_client(reference_id)
  WHERE reference_id = 'gbfm-listening-room';
