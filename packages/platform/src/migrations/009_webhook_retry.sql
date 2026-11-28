ALTER TABLE webhook_events ADD COLUMN next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX webhook_pending ON webhook_events(next_attempt_at,id) WHERE processed_at IS NULL;
