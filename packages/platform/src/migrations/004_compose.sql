-- CloudDeploy Pro: Compose app support
-- Applied: 004_compose.sql

-- Add compose columns to projects
ALTER TABLE projects
    ADD COLUMN IF NOT EXISTS compose_file TEXT,
    ADD COLUMN IF NOT EXISTS compose_env JSONB DEFAULT '{}';

-- Add compose columns to deployments
ALTER TABLE deployments
    ADD COLUMN IF NOT EXISTS compose JSONB;

-- Service logs for compose apps
CREATE TABLE IF NOT EXISTS service_logs (
    id BIGSERIAL PRIMARY KEY,
    deployment_id UUID NOT NULL REFERENCES deployments(id) ON DELETE CASCADE,
    service_name TEXT NOT NULL,
    log_text TEXT NOT NULL,
    stream TEXT NOT NULL CHECK (stream IN ('stdout', 'stderr')),
    timestamp TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_service_logs_deployment_id ON service_logs(deployment_id);
CREATE INDEX IF NOT EXISTS idx_service_logs_timestamp ON service_logs(timestamp DESC);