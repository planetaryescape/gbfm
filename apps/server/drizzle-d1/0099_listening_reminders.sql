ALTER TABLE music_reminder ADD COLUMN source_client_id TEXT;
--> statement-breakpoint
ALTER TABLE music_reminder ADD COLUMN delivery_hold TEXT CHECK (
  delivery_hold IS NULL OR (
    delivery_hold IN ('verify_email', 'notifications_disabled', 'recipient_suppressed', 'account_unavailable')
    AND source_client_id IS NOT NULL AND dispatch_state = 'open' AND is_sent = 0 AND status = 'pending'
  )
);
--> statement-breakpoint
CREATE INDEX music_reminder_upcoming_page_idx ON music_reminder (user_id, reminder_date, id)
  WHERE is_sent = 0 AND dispatch_state != 'cancelled';
--> statement-breakpoint
CREATE INDEX music_reminder_sent_page_idx ON music_reminder (user_id, reminder_date, id)
  WHERE is_sent = 1 AND dispatch_state != 'cancelled';
--> statement-breakpoint
CREATE INDEX music_reminder_cancelled_page_idx ON music_reminder (user_id, reminder_date, id)
  WHERE dispatch_state = 'cancelled';
