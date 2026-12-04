CREATE TABLE "user_security_event" (
	"id" uuid PRIMARY KEY NOT NULL,
	"user_id" uuid NOT NULL,
	"event_type" text NOT NULL,
	"request_id" uuid NOT NULL,
	"ip" "inet",
	"user_agent" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "security_event_type_valid" CHECK ("user_security_event"."event_type" IN ('sign_in','sign_out','global_sign_out','passkey_added','passkey_removed','step_up','account_deleted'))
);
--> statement-breakpoint
ALTER TABLE "user_security_event" ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "theme" text DEFAULT 'dark' NOT NULL;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "deletion_username" text;
--> statement-breakpoint
ALTER TABLE "app_user" ADD COLUMN "deletion_retry_at" timestamp with time zone;
--> statement-breakpoint
ALTER TABLE "user_security_event" ADD CONSTRAINT "user_security_event_user_id_app_user_id_fk" FOREIGN KEY ("user_id") REFERENCES "public"."app_user"("id") ON DELETE no action ON UPDATE no action;
--> statement-breakpoint
CREATE INDEX "security_user_time" ON "user_security_event" USING btree ("user_id","created_at","id");
--> statement-breakpoint
CREATE INDEX "user_deletion_due" ON "app_user" USING btree ("deletion_retry_at") WHERE "app_user"."deletion_retry_at" IS NOT NULL;
--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "user_theme_valid" CHECK ("app_user"."theme" IN ('dark','light'));
--> statement-breakpoint
ALTER TABLE "app_user" ADD CONSTRAINT "user_deletion_queue" CHECK (("app_user"."deletion_username" IS NULL AND "app_user"."deletion_retry_at" IS NULL) OR ("app_user"."deleted_at" IS NOT NULL AND "app_user"."deletion_username" IS NOT NULL AND "app_user"."deletion_retry_at" IS NOT NULL));
--> statement-breakpoint
DROP POLICY "user_self" ON "app_user";
--> statement-breakpoint
CREATE POLICY "user_self_update" ON "app_user" AS PERMISSIVE FOR UPDATE TO "mba_app" USING ("app_user"."id" = NULLIF(current_setting('app.user_id', true), '')::uuid AND "app_user"."deleted_at" IS NULL) WITH CHECK ("app_user"."id" = NULLIF(current_setting('app.user_id', true), '')::uuid AND "app_user"."deleted_at" IS NULL);
--> statement-breakpoint
CREATE POLICY "user_definer_insert" ON "app_user" AS PERMISSIVE FOR INSERT TO "mba_migrator" WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "user_definer_update" ON "app_user" AS PERMISSIVE FOR UPDATE TO "mba_migrator" USING (true) WITH CHECK (true);
--> statement-breakpoint
CREATE POLICY "audit_definer_insert" ON "audit_log" AS PERMISSIVE FOR INSERT TO "mba_migrator" WITH CHECK ("audit_log"."actor_user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid AND "audit_log"."action" = 'account.delete');
--> statement-breakpoint
CREATE POLICY "member_definer_delete" ON "org_member" AS PERMISSIVE FOR DELETE TO "mba_migrator" USING ("org_member"."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "member_own_memberships" ON "org_member" AS PERMISSIVE FOR SELECT TO "mba_app" USING (NULLIF(current_setting('app.org_id', true), '')::uuid IS NULL AND "org_member"."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "user_self" ON "app_user" AS PERMISSIVE FOR SELECT TO "mba_app" USING ("app_user"."id" = NULLIF(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
CREATE POLICY "security_event_self" ON "user_security_event" AS PERMISSIVE FOR ALL TO "mba_app" USING ("user_security_event"."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid) WITH CHECK ("user_security_event"."user_id" = NULLIF(current_setting('app.user_id', true), '')::uuid);
--> statement-breakpoint
ALTER TABLE public.user_security_event FORCE ROW LEVEL SECURITY;
GRANT SELECT, INSERT ON public.user_security_event TO mba_app;
REVOKE UPDATE ON public.app_user FROM mba_app;
GRANT UPDATE(full_name,locale,timezone,theme,updated_at) ON public.app_user TO mba_app;
GRANT UPDATE(deletion_retry_at,deletion_username) ON public.app_user TO mba_system;
--> statement-breakpoint
-- The API supplies the subject from a verified access token, never a route
-- parameter. Before bootstrap, the subject has no corresponding local UUID.
CREATE FUNCTION public.app_account_id() RETURNS uuid
LANGUAGE sql STABLE SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 SELECT id FROM public.app_user WHERE cognito_sub = NULLIF(current_setting('app.cognito_sub',true),'')
$$;
REVOKE ALL ON FUNCTION public.app_account_id() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_account_id() TO mba_app;
--> statement-breakpoint
CREATE FUNCTION public.app_upsert_user(p_sub text, p_email text, p_full_name text)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE account_id uuid;
BEGIN
 IF p_sub IS NULL OR p_sub IS DISTINCT FROM NULLIF(current_setting('app.cognito_sub',true),'') THEN
   RAISE EXCEPTION 'SUBJECT_REQUIRED' USING ERRCODE='42501';
 END IF;
 IF p_email ~* '@invalid$' THEN RAISE EXCEPTION 'RESERVED_EMAIL'; END IF;
 INSERT INTO public.app_user AS u(id,cognito_sub,email,full_name)
 VALUES (NULLIF(current_setting('app.new_user_id',true),'')::uuid,p_sub,p_email,p_full_name)
 ON CONFLICT(cognito_sub) DO UPDATE SET email=EXCLUDED.email,
   updated_at=CASE WHEN u.email::text IS DISTINCT FROM EXCLUDED.email::text THEN now() ELSE u.updated_at END
 WHERE u.deleted_at IS NULL
 RETURNING id INTO account_id;
 IF account_id IS NULL THEN RAISE EXCEPTION 'ACCOUNT_DELETED'; END IF;
 RETURN account_id;
END $$;
REVOKE ALL ON FUNCTION public.app_upsert_user(text,text,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_upsert_user(text,text,text) TO mba_app;
--> statement-breakpoint
-- A membership created while deletion is collecting memberships must finish
-- before that collection, or observe the tombstone and fail.
CREATE FUNCTION public.app_require_active_member() RETURNS trigger LANGUAGE plpgsql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
BEGIN
 PERFORM 1 FROM public.app_user WHERE id=NEW.user_id AND deleted_at IS NULL FOR SHARE;
 IF NOT FOUND THEN RAISE EXCEPTION 'ACCOUNT_NOT_ACTIVE' USING ERRCODE='23514'; END IF;
 RETURN NEW;
END $$;
REVOKE ALL ON FUNCTION public.app_require_active_member() FROM PUBLIC;
CREATE TRIGGER membership_requires_active_user BEFORE INSERT OR UPDATE OF user_id, org_id ON public.org_member
FOR EACH ROW EXECUTE FUNCTION public.app_require_active_member();
--> statement-breakpoint
CREATE FUNCTION public.app_begin_account_deletion(p_username text,p_audit_ids jsonb,p_request uuid,p_ip inet,p_agent text)
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
DECLARE actor public.app_user%ROWTYPE; blocked jsonb;
BEGIN
 SELECT * INTO STRICT actor FROM public.app_user WHERE id=public.app_account_id()
 AND id=NULLIF(current_setting('app.user_id',true),'')::uuid FOR UPDATE;
 IF actor.deleted_at IS NOT NULL THEN
   IF actor.deletion_username IS NULL THEN RETURN jsonb_build_object('state','complete'); END IF;
   RETURN jsonb_build_object('state','pending','username',actor.deletion_username);
 END IF;
 -- Owner changes also serialize against these parent rows in the F02 trigger.
 PERFORM o.id FROM public.organization o JOIN public.org_member m ON m.org_id=o.id
 WHERE m.user_id=actor.id ORDER BY o.id FOR UPDATE OF o;
 SELECT jsonb_agg(jsonb_build_object('slug',o.slug::text,'name',o.name) ORDER BY o.slug::text) INTO blocked
 FROM public.org_member m JOIN public.organization o ON m.org_id=o.id
 WHERE m.user_id=actor.id AND m.role='owner' AND NOT EXISTS (
    SELECT 1 FROM public.org_member peer WHERE peer.org_id=m.org_id AND peer.role='owner' AND peer.user_id<>actor.id
 );
 IF blocked IS NOT NULL THEN RETURN jsonb_build_object('state','blocked','organizations',blocked); END IF;
 WITH removed AS (
   DELETE FROM public.org_member WHERE user_id=actor.id RETURNING org_id,role
 )
 INSERT INTO public.audit_log(id,org_id,actor_user_id,actor_type,action,target_type,target_id,summary,ip,user_agent,request_id)
 SELECT (p_audit_ids->>m.org_id::text)::uuid, m.org_id,actor.id,'user','account.delete','app_user',actor.id,
   jsonb_build_object('removedRole',m.role),p_ip,p_agent,p_request
 FROM removed m;
 UPDATE public.app_user SET deleted_at=now(),updated_at=now(),email='deleted+'||actor.id||'@invalid',
  full_name=NULL,deletion_username=p_username,deletion_retry_at=now()+interval '1 minute'
 WHERE id=actor.id;
 RETURN jsonb_build_object('state','pending','username',p_username);
END $$;
REVOKE ALL ON FUNCTION public.app_begin_account_deletion(text,jsonb,uuid,inet,text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_begin_account_deletion(text,jsonb,uuid,inet,text) TO mba_app;
--> statement-breakpoint
CREATE FUNCTION public.app_complete_account_deletion() RETURNS void LANGUAGE sql
SECURITY DEFINER SET search_path=pg_catalog,pg_temp AS $$
 UPDATE public.app_user SET deletion_username=NULL,deletion_retry_at=NULL
 WHERE id=public.app_account_id() AND deleted_at IS NOT NULL
$$;
REVOKE ALL ON FUNCTION public.app_complete_account_deletion() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.app_complete_account_deletion() TO mba_app;
