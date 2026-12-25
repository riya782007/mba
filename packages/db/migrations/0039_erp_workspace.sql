-- Shared workspace: notes and tasks the shop's team writes to each other,
-- either general or linked to a bill, invoice, purchase, item, customer or
-- supplier. A mention (or a task assigned to someone) puts the post in that
-- person's inbox until they open it. subject_label keeps the document number
-- or code as it was when the post was written.
CREATE TABLE erp_post (
  id uuid PRIMARY KEY,
  org_id uuid NOT NULL REFERENCES organization(id),
  kind text NOT NULL CHECK(kind IN ('note','task')),
  subject_type text NOT NULL CHECK(subject_type IN ('general','bill','invoice','purchase','style','customer','vendor')),
  subject_id uuid,
  subject_label text CHECK(subject_label IS NULL OR char_length(subject_label) BETWEEN 1 AND 40),
  body text NOT NULL CHECK(char_length(body) BETWEEN 1 AND 2000),
  assignee uuid REFERENCES app_user(id),
  due date,
  status text CHECK(status IN ('open','done')),
  done_at timestamptz,
  done_by uuid REFERENCES app_user(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  created_by uuid NOT NULL REFERENCES app_user(id),
  updated_at timestamptz NOT NULL DEFAULT now(),
  updated_by uuid REFERENCES app_user(id),
  version int NOT NULL DEFAULT 1 CHECK(version>0),
  UNIQUE(org_id,id),
  CONSTRAINT erp_post_subject CHECK((subject_type='general')=(subject_id IS NULL) AND (subject_id IS NULL)=(subject_label IS NULL)),
  CONSTRAINT erp_post_task_status CHECK((kind='task')=(status IS NOT NULL)),
  CONSTRAINT erp_post_task_fields CHECK(kind='task' OR (assignee IS NULL AND due IS NULL)),
  CONSTRAINT erp_post_done CHECK((coalesce(status,'')='done')=(done_at IS NOT NULL) AND (done_at IS NULL)=(done_by IS NULL))
);
--> statement-breakpoint
CREATE INDEX erp_post_subject_idx ON erp_post(org_id,subject_type,subject_id,id);
--> statement-breakpoint
CREATE INDEX erp_post_open_task ON erp_post(org_id,assignee,due) WHERE status='open';
--> statement-breakpoint
CREATE TABLE erp_post_mention (
  org_id uuid NOT NULL REFERENCES organization(id),
  post_id uuid NOT NULL,
  user_id uuid NOT NULL REFERENCES app_user(id),
  read_at timestamptz,
  PRIMARY KEY(org_id,post_id,user_id),
  FOREIGN KEY(org_id,post_id) REFERENCES erp_post(org_id,id)
);
--> statement-breakpoint
CREATE INDEX erp_post_mention_unread ON erp_post_mention(org_id,user_id) WHERE read_at IS NULL;
--> statement-breakpoint
ALTER TABLE erp_post ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_post FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_post USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
ALTER TABLE erp_post_mention ENABLE ROW LEVEL SECURITY;
--> statement-breakpoint
ALTER TABLE erp_post_mention FORCE ROW LEVEL SECURITY;
--> statement-breakpoint
CREATE POLICY tenant_scope ON erp_post_mention USING (org_id=NULLIF(current_setting('app.org_id',true),'')::uuid)
 WITH CHECK(org_id=NULLIF(current_setting('app.org_id',true),'')::uuid);
--> statement-breakpoint
REVOKE ALL ON erp_post FROM mba_app;
--> statement-breakpoint
REVOKE ALL ON erp_post_mention FROM mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_post TO mba_app;
--> statement-breakpoint
GRANT UPDATE(status,done_at,done_by,updated_at,updated_by,version) ON erp_post TO mba_app;
--> statement-breakpoint
GRANT SELECT,INSERT ON erp_post_mention TO mba_app;
--> statement-breakpoint
GRANT UPDATE(read_at) ON erp_post_mention TO mba_app;
