-- CloudDeploy Pro: Repository source tracking
-- Applied: 003_repository_sources.sql

-- Add webhook tracking to projects
ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS webhook_secret TEXT,
    ADD COLUMN IF NOT EXISTS webhook_id BIGINT,
    ADD COLUMN IF NOT EXISTS last_deployed_commit TEXT;

-- GitHub webhook events table for deduplication
CREATE TABLE IF NOT EXISTS webhook_events (
    id BIGSERIAL PRIMARY KEY,
    delivery_id TEXT NOT NULL UNIQUE,
    event_type TEXT NOT NULL,
    project_id UUID REFERENCES projects(id) ON DELETE SET NULL,
    payload JSONB NOT NULL,
    processed_at TIMESTAMPTZ,
    error TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_webhook_events_delivery_id ON webhook_events(delivery_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_project_id ON webhook_events(project_id);
CREATE INDEX IF NOT EXISTS idx_webhook_events_created_at ON webhook_events(created_at DESC);

-- Repository cache for metadata (stars, description, etc.)
CREATE TABLE IF NOT EXISTS repository_cache (
    repo_url TEXT PRIMARY KEY,
    full_name TEXT NOT NULL,
    description TEXT,
    stars INTEGER DEFAULT 0,
    default_branch TEXT NOT NULL DEFAULT 'main',
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_repository_cache_updated_at ON repository_cache(updated_at);