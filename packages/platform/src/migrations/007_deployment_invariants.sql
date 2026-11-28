ALTER TABLE deployments DROP CONSTRAINT IF EXISTS deployments_one_active_per_project;
CREATE UNIQUE INDEX IF NOT EXISTS deployments_one_active_per_project ON deployments(project_id) WHERE status IN ('pending','building','deploying');
CREATE UNIQUE INDEX IF NOT EXISTS deployments_one_live_per_project ON deployments(project_id) WHERE status='live';
DROP TRIGGER IF EXISTS enforce_deployment_transitions_trigger ON deployments;
CREATE OR REPLACE FUNCTION deployments_check_transition() RETURNS trigger AS $$
DECLARE
  allowed TEXT[];
BEGIN
  IF NEW.status = OLD.status THEN
    NEW.updated_at := now();
    RETURN NEW;
  END IF;

  allowed := CASE OLD.status
    WHEN 'pending' THEN ARRAY['building', 'deploying', 'failed', 'cancelled']
    WHEN 'building' THEN ARRAY['deploying', 'failed', 'cancelled']
    WHEN 'deploying' THEN ARRAY['live', 'failed', 'cancelled']
    WHEN 'live' THEN ARRAY['superseded']
    ELSE ARRAY[]::TEXT[]
  END;

  IF NOT (NEW.status = ANY (allowed)) THEN
    RAISE EXCEPTION 'invalid deployment transition % -> %', OLD.status, NEW.status
      USING ERRCODE = 'check_violation';
  END IF;

  NEW.updated_at := now();
  IF OLD.status = 'pending' AND NEW.started_at IS NULL THEN
    NEW.started_at := now();
  END IF;
  IF NEW.status = 'deploying' AND NEW.deploy_started_at IS NULL THEN
    NEW.deploy_started_at := now();
  END IF;
  IF NEW.status IN ('live', 'failed', 'cancelled') AND NEW.finished_at IS NULL THEN
    NEW.finished_at := now();
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER deployments_transition BEFORE UPDATE ON deployments FOR EACH ROW EXECUTE FUNCTION deployments_check_transition();
