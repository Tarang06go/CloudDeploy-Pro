-- CloudDeploy Pro: Row Level Security for multi-tenancy
-- Applied: 002_row_level_security.sql

-- Enable RLS on projects and deployments
ALTER TABLE projects ENABLE ROW LEVEL SECURITY;
ALTER TABLE deployments ENABLE ROW LEVEL SECURITY;

-- Policy: users can only see their own projects
-- In single-user mode (no auth context), allow all access
-- In multi-user mode, check current_setting('app.current_user_id')

CREATE POLICY projects_select_policy ON projects
    FOR SELECT USING (
        current_setting('app.current_user_id', true) = '' OR
        current_setting('app.current_user_id', true) IS NULL OR
        id IN (
            SELECT project_id FROM project_members WHERE user_id = current_setting('app.current_user_id')
        )
    );

CREATE POLICY projects_insert_policy ON projects
    FOR INSERT WITH CHECK (
        current_setting('app.current_user_id', true) = '' OR
        current_setting('app.current_user_id', true) IS NULL OR
        current_setting('app.current_user_id') = current_setting('app.current_user_id')
    );

CREATE POLICY projects_update_policy ON projects
    FOR UPDATE USING (
        current_setting('app.current_user_id', true) = '' OR
        current_setting('app.current_user_id', true) IS NULL OR
        id IN (
            SELECT project_id FROM project_members WHERE user_id = current_setting('app.current_user_id')
        )
    );

CREATE POLICY projects_delete_policy ON projects
    FOR DELETE USING (
        current_setting('app.current_user_id', true) = '' OR
        current_setting('app.current_user_id', true) IS NULL OR
        id IN (
            SELECT project_id FROM project_members WHERE user_id = current_setting('app.current_user_id') AND role = 'owner'
        )
    );

-- Deployments follow project ownership
CREATE POLICY deployments_select_policy ON deployments
    FOR SELECT USING (
        current_setting('app.current_user_id', true) = '' OR
        current_setting('app.current_user_id', true) IS NULL OR
        project_id IN (
            SELECT project_id FROM project_members WHERE user_id = current_setting('app.current_user_id')
        )
    );

CREATE POLICY deployments_insert_policy ON deployments
    FOR INSERT WITH CHECK (
        current_setting('app.current_user_id', true) = '' OR
        current_setting('app.current_user_id', true) IS NULL OR
        project_id IN (
            SELECT project_id FROM project_members WHERE user_id = current_setting('app.current_user_id')
        )
    );

CREATE POLICY deployments_update_policy ON deployments
    FOR UPDATE USING (
        current_setting('app.current_user_id', true) = '' OR
        current_setting('app.current_user_id', true) IS NULL OR
        project_id IN (
            SELECT project_id FROM project_members WHERE user_id = current_setting('app.current_user_id')
        )
    );

-- Project members table for multi-user support (future)
CREATE TABLE IF NOT EXISTS project_members (
    project_id UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'member' CHECK (role IN ('owner', 'admin', 'member', 'viewer')),
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    PRIMARY KEY (project_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_project_members_user_id ON project_members(user_id);