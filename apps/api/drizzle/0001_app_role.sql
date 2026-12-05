-- The API logs in as a member of wg_app, never as the owner that runs migrations.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'wg_app') THEN
    CREATE ROLE wg_app NOLOGIN;
  END IF;
END
$$;
--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO wg_app;
--> statement-breakpoint
REVOKE ALL ON audit_log FROM PUBLIC;
--> statement-breakpoint
-- append-only: no UPDATE, DELETE or TRUNCATE
GRANT SELECT, INSERT ON audit_log TO wg_app;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON demo_state TO wg_app;
