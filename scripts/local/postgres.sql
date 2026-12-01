-- Executed as the local postgres administrator. Existing F01 volumes can use
-- the same bootstrap as a fresh cluster without dropping roles or data.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mba_migrator') THEN
    CREATE ROLE mba_migrator LOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mba_app') THEN
    CREATE ROLE mba_app LOGIN NOSUPERUSER NOBYPASSRLS;
  END IF;
  IF NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'mba_system') THEN
    CREATE ROLE mba_system LOGIN NOSUPERUSER BYPASSRLS;
  END IF;
END
$$;
ALTER ROLE mba_system BYPASSRLS;
ALTER DATABASE mba OWNER TO mba_migrator;
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
CREATE EXTENSION IF NOT EXISTS vector;
CREATE EXTENSION IF NOT EXISTS citext;
CREATE EXTENSION IF NOT EXISTS pgcrypto;
