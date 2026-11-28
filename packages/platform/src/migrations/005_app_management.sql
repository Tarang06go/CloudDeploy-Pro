-- CloudDeploy Pro: App management features (settings, logs, auto-stop)
-- Applied: 005_app_management.sql

-- Project settings audit log
CREATE TABLE IF NOT EXISTS project_audit_log (
    id BIGSERIAL PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT,
    action TEXT NOT NULL,
    old_value JSONB,
    new_value JSONB,
    ip_address INET,
    user_agent TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_project_audit_log_project_id ON project_audit_log(project_id);
CREATE INDEX IF NOT EXISTS idx_project_audit_log_created_at ON project_audit_log(created_at DESC);

-- Resource usage tracking (for limits and billing)
CREATE TABLE IF NOT EXISTS resource_usage (
    id BIGSERIAL PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    deployment_id UUID REFERENCES deployments(id) ON DELETE SET NULL,
    cpu_seconds NUMERIC(12, 3) NOT NULL DEFAULT 0,
    memory_mb_seconds BIGINT NOT NULL DEFAULT 0,
    network_rx_bytes BIGINT NOT NULL DEFAULT 0,
    network_tx_bytes BIGINT NOT NULL DEFAULT 0,
    storage_mb_seconds BIGINT NOT NULL DEFAULT 0,
    period_start TIMESTAMPTZ NOT NULL,
    period_end TIMESTAMPTZ NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_resource_usage_project_id ON resource_usage(project_id);
CREATE INDEX IF NOT EXISTS idx_resource_usage_period ON resource_usage(period_start, period_end);

-- Build cache entries
CREATE TABLE IF NOT EXISTS build_cache (
    id BIGSERIAL PRIMARY KEY,
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    cache_key TEXT NOT NULL,
    cache_type TEXT NOT NULL CHECK (cache_type IN ('layer', 'context')),
    size_bytes BIGINT NOT NULL,
    last_used_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    expires_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    UNIQUE (project_id, cache_key)
);

CREATE INDEX IF NOT EXISTS idx_build_cache_project_id ON build_cache(project_id);
CREATE INDEX IF NOT EXISTS idx_build_cache_expires_at ON build_cache(expires_at);