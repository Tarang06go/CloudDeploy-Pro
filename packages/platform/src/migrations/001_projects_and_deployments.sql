-- CloudDeploy Pro: Core projects and deployments schema
-- Applied: 001_projects_and_deployments.sql

-- Projects table
CREATE TABLE IF NOT EXISTS projects (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name TEXT NOT NULL UNIQUE,
    source_type TEXT NOT NULL CHECK (source_type IN ('image', 'repo')),
    image TEXT,
    repo_url TEXT,
    branch TEXT,
    dockerfile_path TEXT,
    compose_service TEXT,
    container_port INTEGER,
    health_check_path TEXT NOT NULL DEFAULT '/',
    env JSONB NOT NULL DEFAULT '{}',
    assigned_port INTEGER NOT NULL UNIQUE,
    desired_state TEXT NOT NULL DEFAULT 'running' CHECK (desired_state IN ('running', 'stopped')),
    stop_reason TEXT CHECK (stop_reason IN ('user', 'idle')),
    last_active_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    deleted_at TIMESTAMPTZ,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Deployments table
CREATE TABLE IF NOT EXISTS deployments (
    id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'building', 'deploying', 'live', 'failed', 'superseded', 'cancelled')),
    image_ref TEXT,
    commit_sha TEXT,
    dockerfile_path TEXT,
    context_path TEXT,
    container_port INTEGER,
    compose JSONB,
    rollback_of UUID REFERENCES deployments(id),
    failure_reason TEXT,
    build_log TEXT,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    started_at TIMESTAMPTZ,
    deploy_started_at TIMESTAMPTZ,
    finished_at TIMESTAMPTZ,
    CONSTRAINT deployments_one_active_per_project EXCLUDE USING gist (
        project_id WITH =,
        status WITH =
    ) WHERE (status IN ('pending', 'building', 'deploying'))
);

-- Indexes
CREATE INDEX IF NOT EXISTS idx_projects_deleted_at ON projects(deleted_at);
CREATE INDEX IF NOT EXISTS idx_projects_desired_state ON projects(desired_state);
CREATE INDEX IF NOT EXISTS idx_projects_last_active_at ON projects(last_active_at);
CREATE INDEX IF NOT EXISTS idx_deployments_project_id ON deployments(project_id);
CREATE INDEX IF NOT EXISTS idx_deployments_status ON deployments(status);
CREATE INDEX IF NOT EXISTS idx_deployments_created_at ON deployments(created_at DESC);
CREATE INDEX IF NOT EXISTS idx_deployments_rollback_of ON deployments(rollback_of);

-- Updated_at trigger
CREATE OR REPLACE FUNCTION update_updated_at_column()
RETURNS TRIGGER AS $$
BEGIN
    NEW.updated_at = NOW();
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS update_projects_updated_at ON projects;
CREATE TRIGGER update_projects_updated_at
    BEFORE UPDATE ON projects
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

DROP TRIGGER IF EXISTS update_deployments_updated_at ON deployments;
CREATE TRIGGER update_deployments_updated_at
    BEFORE UPDATE ON deployments
    FOR EACH ROW EXECUTE FUNCTION update_updated_at_column();

-- Deployment state machine trigger
CREATE OR REPLACE FUNCTION enforce_deployment_transitions()
RETURNS TRIGGER AS $$
DECLARE
    valid_transition BOOLEAN;
BEGIN
    IF OLD.status = NEW.status THEN
        RETURN NEW;
    END IF;

    valid_transition := CASE OLD.status
        WHEN 'pending' THEN NEW.status IN ('building', 'deploying', 'failed', 'cancelled')
        WHEN 'building' THEN NEW.status IN ('deploying', 'failed', 'cancelled')
        WHEN 'deploying' THEN NEW.status IN ('live', 'failed', 'cancelled')
        WHEN 'live' THEN NEW.status IN ('superseded')
        WHEN 'failed' THEN FALSE
        WHEN 'superseded' THEN FALSE
        WHEN 'cancelled' THEN FALSE
        ELSE FALSE
    END;

    IF NOT valid_transition THEN
        RAISE EXCEPTION 'Invalid deployment transition: % -> %', OLD.status, NEW.status;
    END IF;

    RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS enforce_deployment_transitions_trigger ON deployments;
CREATE TRIGGER enforce_deployment_transitions_trigger
    BEFORE UPDATE ON deployments
    FOR EACH ROW EXECUTE FUNCTION enforce_deployment_transitions();