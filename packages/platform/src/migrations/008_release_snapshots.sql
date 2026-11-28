ALTER TABLE deployments ADD COLUMN config_snapshot jsonb;
-- Capture configuration in the same transaction that enqueues the deployment.
CREATE FUNCTION snapshot_deployment() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.rollback_of IS NOT NULL THEN
    SELECT config_snapshot INTO NEW.config_snapshot FROM deployments
      WHERE id = NEW.rollback_of AND project_id = NEW.project_id;
  END IF;
  IF NEW.config_snapshot IS NULL THEN
    SELECT jsonb_build_object('env', env, 'healthCheckPath', health_check_path,
      'containerPort', container_port, 'branch', branch, 'dockerfilePath', dockerfile_path,
      'composeService', compose_service) INTO NEW.config_snapshot FROM projects WHERE id = NEW.project_id;
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER snapshot_deployment BEFORE INSERT ON deployments FOR EACH ROW EXECUTE FUNCTION snapshot_deployment();
