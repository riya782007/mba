CREATE EXTENSION IF NOT EXISTS pgcrypto;
--> statement-breakpoint
CREATE EXTENSION IF NOT EXISTS citext;
--> statement-breakpoint
-- A metadata-only rename preserves F01 receipt timestamps and deduplication keys.
ALTER TABLE public.job_execution RENAME COLUMN executed_at TO created_at;
--> statement-breakpoint
CREATE TABLE "app_user" (
	"id" uuid PRIMARY KEY NOT NULL,
	"cognito_sub" text NOT NULL,
	"email" "citext" NOT NULL,
	"full_name" text,
	"locale" text DEFAULT 'en-IN' NOT NULL,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "app_user_cognito_sub_unique" UNIQUE("cognito_sub"),
	CONSTRAINT "app_user_email_unique" UNIQUE("email")
);

--> statement-breakpoint
ALTER TABLE "app_user" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" uuid PRIMARY KEY NOT NULL,
	"org_id" uuid NOT NULL,
	"actor_user_id" uuid,
	"actor_type" text NOT NULL,
	"action" text NOT NULL,
	"target_type" text NOT NULL,
	"target_id" uuid NOT NULL,
	"venture_id" uuid,
	"summary" jsonb DEFAULT '{}'::jsonb NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"request_id" uuid NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "audit_log_actor_type" CHECK ("audit_log"."actor_type" IN ('user','system','ai'))
);

--> statement-breakpoint
ALTER TABLE "audit_log" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "idempotency_record" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"key" text NOT NULL,
	"request_hash" text NOT NULL,
	"response_status" integer NOT NULL,
	"response_body" jsonb NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "idempotency_record_org_id_user_id_key_pk" PRIMARY KEY("org_id","user_id","key"),
	CONSTRAINT "idempotency_response_status" CHECK ("idempotency_record"."response_status" BETWEEN 100 AND 599)
);

--> statement-breakpoint
ALTER TABLE "idempotency_record" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "org_member" (
	"org_id" uuid NOT NULL,
	"user_id" uuid NOT NULL,
	"role" text NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	CONSTRAINT "org_member_org_id_user_id_pk" PRIMARY KEY("org_id","user_id"),
	CONSTRAINT "org_member_role_valid" CHECK ("org_member"."role" IN ('owner','admin','manager','accountant','member','viewer')),
	CONSTRAINT "org_member_version_positive" CHECK ("org_member"."version" > 0)
);

--> statement-breakpoint
ALTER TABLE "org_member" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE TABLE "organization" (
	"id" uuid PRIMARY KEY NOT NULL,
	"slug" "citext" NOT NULL,
	"name" text NOT NULL,
	"plan" text DEFAULT 'free' NOT NULL,
	"base_currency" char(3) DEFAULT 'INR' NOT NULL,
	"timezone" text DEFAULT 'Asia/Kolkata' NOT NULL,
	"ai_access_level" text DEFAULT 'full' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"created_by" uuid NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_by" uuid NOT NULL,
	"version" integer DEFAULT 1 NOT NULL,
	"deleted_at" timestamp with time zone,
	CONSTRAINT "organization_slug_unique" UNIQUE("slug"),
	CONSTRAINT "organization_slug_format" CHECK ("organization"."slug"::text COLLATE "C" ~ '^[a-z0-9][a-z0-9-]{1,38}[a-z0-9]$'),
	CONSTRAINT "organization_name_length" CHECK (char_length("organization"."name") BETWEEN 1 AND 80),
	CONSTRAINT "organization_currency_format" CHECK ("organization"."base_currency"::text COLLATE "C" ~ '^[A-Z]{3}$'),
	CONSTRAINT "organization_ai_access_level" CHECK ("organization"."ai_access_level" IN ('off','structure_only','full')),
	CONSTRAINT "organization_version_positive" CHECK ("organization"."version" > 0)
);

--> statement-breakpoint
ALTER TABLE "organization" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "job_execution" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "job_execution" ADD COLUMN "org_id" uuid;
--> statement-breakpoint
ALTER TABLE "job_execution" ADD COLUMN "job_type" text DEFAULT 'ping' NOT NULL;
--> statement-breakpoint
ALTER TABLE "job_execution" ADD COLUMN "status" text DEFAULT 'completed' NOT NULL;
--> statement-breakpoint
ALTER TABLE "job_execution" ADD COLUMN "result" jsonb;
--> statement-breakpoint
ALTER TABLE "job_execution" ADD COLUMN "completed_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_app_user_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "idempotency_record" ADD CONSTRAINT "idempotency_record_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "idempotency_record" ADD CONSTRAINT "idempotency_record_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "org_member" ADD CONSTRAINT "org_member_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "org_member" ADD CONSTRAINT "org_member_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "org_member" ADD CONSTRAINT "org_member_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "org_member" ADD CONSTRAINT "org_member_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_created_by_app_user_id_fk" FOREIGN KEY ("created_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
ALTER TABLE "organization" ADD CONSTRAINT "organization_updated_by_app_user_id_fk" FOREIGN KEY ("updated_by") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "audit_log_org_created" ON "audit_log" USING btree ("org_id","created_at");
--> statement-breakpoint
CREATE INDEX "org_member_user_org" ON "org_member" USING btree ("user_id","org_id");
--> statement-breakpoint
ALTER TABLE "job_execution" ADD CONSTRAINT "job_execution_org_id_organization_id_fk" FOREIGN KEY ("org_id") REFERENCES "public"."organization"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "job_execution_org_created" ON "job_execution" USING btree ("org_id","created_at");
--> statement-breakpoint
ALTER TABLE "job_execution" ADD CONSTRAINT "job_execution_new_org" CHECK ("job_execution"."org_id" IS NOT NULL) NOT VALID;
--> statement-breakpoint
-- FORCE RLS applies to the definer too. The owner-only SELECT policies allow these
-- fixed queries to read membership and profile data. No user-supplied SQL or
-- caller-controlled name resolution runs under the schema owner's authority.
CREATE FUNCTION public.app_is_member(target_org uuid)
RETURNS boolean LANGUAGE sql STABLE SECURITY DEFINER
SET search_path = pg_catalog, pg_temp
AS $$
  SELECT EXISTS (
    SELECT FROM public.org_member
     WHERE org_id = target_org
       AND user_id = NULLIF(current_setting('app.user_id', true), '')::uuid
  )
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_is_member(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_is_member(uuid) TO mba_app;
--> statement-breakpoint
CREATE FUNCTION public.app_org_member_profiles(target_org uuid)
RETURNS TABLE (id uuid, full_name text, email public.citext)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
  SELECT u.id, u.full_name, u.email
  FROM public.org_member AS m JOIN public.app_user AS u ON u.id = m.user_id
  WHERE m.org_id = target_org
    AND target_org = NULLIF(current_setting('app.org_id', true), '')::uuid
    AND public.app_is_member(target_org)
    AND u.deleted_at IS NULL
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_org_member_profiles(uuid) FROM PUBLIC;
--> statement-breakpoint
GRANT EXECUTE ON FUNCTION public.app_org_member_profiles(uuid) TO mba_app;
--> statement-breakpoint
CREATE POLICY "job_tenant" ON "job_execution" AS PERMISSIVE FOR ALL TO "mba_app" USING ("job_execution"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK ("job_execution"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "user_self" ON "app_user" AS PERMISSIVE FOR ALL TO "mba_app" USING ("app_user"."id" = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("app_user"."id" = NULLIF(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "user_definer_read" ON "app_user" AS PERMISSIVE FOR SELECT TO "mba_migrator" USING (true);
--> statement-breakpoint
CREATE POLICY "audit_tenant" ON "audit_log" AS PERMISSIVE FOR ALL TO "mba_app" USING ("audit_log"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK ("audit_log"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "idempotency_tenant" ON "idempotency_record" AS PERMISSIVE FOR ALL TO "mba_app" USING ("idempotency_record"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK ("idempotency_record"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "member_tenant" ON "org_member" AS PERMISSIVE FOR ALL TO "mba_app" USING ("org_member"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK ("org_member"."org_id" = NULLIF(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "member_definer_read" ON "org_member" AS PERMISSIVE FOR SELECT TO "mba_migrator" USING (true);
--> statement-breakpoint
CREATE POLICY "organization_current" ON "organization" AS PERMISSIVE FOR ALL TO "mba_app" USING ("organization"."id" = NULLIF(current_setting('app.org_id', true), '')::uuid) WITH CHECK ("organization"."id" = NULLIF(current_setting('app.org_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "organization_memberships" ON "organization" AS PERMISSIVE FOR SELECT TO "mba_app" USING (NULLIF(current_setting('app.org_id', true), '')::uuid IS NULL AND public.app_is_member("organization"."id"));
--> statement-breakpoint
CREATE POLICY "organization_definer_read" ON "organization" AS PERMISSIVE FOR SELECT TO "mba_migrator" USING (true);
--> statement-breakpoint
CREATE POLICY "organization_definer_lock" ON "organization" AS PERMISSIVE FOR UPDATE TO "mba_migrator" USING (true) WITH CHECK (true);
--> statement-breakpoint
ALTER TABLE public.app_user FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.organization FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.org_member FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.job_execution FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.idempotency_record FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE public.audit_log FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
-- Concurrent removals of different owners would otherwise each see the other
-- transaction's old owner row. Updating the parent serializes removals under
-- READ COMMITTED and causes a serialization failure under stronger isolation.
CREATE FUNCTION public.app_lock_owner_change()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
BEGIN
  IF OLD.role = 'owner' THEN
    IF TG_OP = 'DELETE' OR NEW.role <> 'owner' OR NEW.org_id <> OLD.org_id THEN
      UPDATE public.organization SET version = version WHERE id = OLD.org_id;
    END IF;
  END IF;
  IF TG_OP = 'DELETE' THEN RETURN OLD; END IF;
  RETURN NEW;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_lock_owner_change() FROM PUBLIC;
--> statement-breakpoint
CREATE TRIGGER lock_owner_change
BEFORE DELETE OR UPDATE OF role, org_id ON public.org_member
FOR EACH ROW EXECUTE FUNCTION public.app_lock_owner_change();
--> statement-breakpoint
CREATE FUNCTION public.app_require_owner()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, pg_temp
AS $$
DECLARE affected_org uuid;
BEGIN
  IF TG_TABLE_NAME = 'organization' THEN
    affected_org := NEW.id;
  ELSE
    affected_org := OLD.org_id;
  END IF;
  IF EXISTS (SELECT FROM public.organization WHERE id = affected_org)
     AND NOT EXISTS (SELECT FROM public.org_member WHERE org_id = affected_org AND role = 'owner') THEN
    RAISE EXCEPTION 'ORG_LAST_OWNER'
      USING ERRCODE = '23514', CONSTRAINT = 'ORG_LAST_OWNER';
  END IF;
  RETURN NULL;
END
$$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION public.app_require_owner() FROM PUBLIC;
--> statement-breakpoint
-- An organization and its first owner can be created in either application
-- statement order allowed by the foreign keys, in one transaction.
CREATE CONSTRAINT TRIGGER require_initial_owner
AFTER INSERT ON public.organization DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.app_require_owner();
--> statement-breakpoint
CREATE CONSTRAINT TRIGGER retain_owner
AFTER DELETE OR UPDATE ON public.org_member DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW WHEN (OLD.role = 'owner') EXECUTE FUNCTION public.app_require_owner();
--> statement-breakpoint
REVOKE ALL ON public.app_user, public.organization, public.org_member,
  public.job_execution, public.idempotency_record, public.audit_log
  FROM PUBLIC, mba_app, mba_system;
--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON public.app_user, public.organization,
  public.org_member, public.job_execution, public.idempotency_record TO mba_app;
--> statement-breakpoint
GRANT SELECT, INSERT ON public.audit_log TO mba_app, mba_system;
--> statement-breakpoint
-- Cross-tenant jobs may read business state. Grant write access only as a
-- later job requires it; BYPASSRLS alone does not authorize DML.
GRANT SELECT ON public.app_user, public.organization, public.org_member,
  public.job_execution, public.idempotency_record TO mba_system;
