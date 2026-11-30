CREATE EXTENSION IF NOT EXISTS vector;
--> statement-breakpoint
CREATE TABLE "job_execution" (
  "idempotency_key" text PRIMARY KEY NOT NULL,
  "executed_at" timestamptz DEFAULT now() NOT NULL
);
--> statement-breakpoint
-- F02 introduces the full role hierarchy. Deployments that provision an app
-- role before this migration grant only what the ping receipt requires.
DO $$
BEGIN
  IF EXISTS (SELECT FROM pg_roles WHERE rolname = 'mba_app') THEN
    GRANT SELECT, INSERT ON job_execution TO mba_app;
  END IF;
END $$;
