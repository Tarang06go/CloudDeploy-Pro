CREATE TABLE platform_secrets (name text PRIMARY KEY, value text NOT NULL);
ALTER TABLE platform_secrets ENABLE ROW LEVEL SECURITY;
INSERT INTO platform_secrets VALUES ('job-signing',gen_random_uuid()::text || gen_random_uuid()::text);
