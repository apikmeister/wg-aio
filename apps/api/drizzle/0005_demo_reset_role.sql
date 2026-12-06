-- Reset demo logs in as wg_demo_reset, which the host creates only where Demo Mode runs.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'wg_demo_reset') THEN
    GRANT wg_app TO wg_demo_reset;
    GRANT TRUNCATE ON ALL TABLES IN SCHEMA public TO wg_demo_reset;
    -- to put identity counters back after the truncate
    GRANT UPDATE ON ALL SEQUENCES IN SCHEMA public TO wg_demo_reset;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT TRUNCATE ON TABLES TO wg_demo_reset;
    ALTER DEFAULT PRIVILEGES IN SCHEMA public GRANT UPDATE ON SEQUENCES TO wg_demo_reset;
  END IF;
END
$$;
