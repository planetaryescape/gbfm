CREATE TABLE post_viewer_grants (
  post_id TEXT NOT NULL REFERENCES posts(id) ON DELETE CASCADE,
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  granted_by_user_id TEXT REFERENCES user(id) ON DELETE SET NULL,
  granted_at INTEGER NOT NULL,
  PRIMARY KEY (post_id, user_id)
);
--> statement-breakpoint
CREATE INDEX post_viewer_grants_user_post_idx ON post_viewer_grants(user_id, post_id);
--> statement-breakpoint
CREATE INDEX post_viewer_grants_granted_by_idx ON post_viewer_grants(granted_by_user_id);
