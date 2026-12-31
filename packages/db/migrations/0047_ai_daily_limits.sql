-- Short reservations only. No customer data, pictures, prompts or replies.
-- Enforce the IST day even if an application submits an old created_at.
CREATE SCHEMA ai_meter;
--> statement-breakpoint
REVOKE ALL ON SCHEMA ai_meter FROM PUBLIC, mba_app;
--> statement-breakpoint
CREATE TABLE ai_meter.daily (
  day date NOT NULL,
  bucket text NOT NULL,
  attempts integer NOT NULL CHECK (attempts > 0),
  PRIMARY KEY (day, bucket)
);
--> statement-breakpoint
REVOKE ALL ON TABLE ai_meter.daily FROM PUBLIC, mba_app;
--> statement-breakpoint
CREATE FUNCTION ai_meter.reserve_attempt() RETURNS trigger
LANGUAGE plpgsql SECURITY DEFINER SET search_path=pg_catalog AS $$
DECLARE
  today date := (statement_timestamp() AT TIME ZONE 'Asia/Kolkata')::date;
BEGIN
  IF NEW.org_id IS DISTINCT FROM nullif(current_setting('app.org_id', true),'')::uuid THEN
    RAISE insufficient_privilege;
  END IF;
  -- Lock in a consistent order. Either both increments and the attempt
  -- commit together, or the exception rolls the entire reservation back.
  INSERT INTO ai_meter.daily AS d VALUES (today,NEW.org_id::text,1)
    ON CONFLICT (day,bucket) DO UPDATE SET attempts=d.attempts+1 WHERE d.attempts<40;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI_DAILY_LIMIT'; END IF;
  INSERT INTO ai_meter.daily AS d VALUES (today,'all',1)
    ON CONFLICT (day,bucket) DO UPDATE SET attempts=d.attempts+1 WHERE d.attempts<400;
  IF NOT FOUND THEN RAISE EXCEPTION 'AI_DAILY_LIMIT'; END IF;
  RETURN NEW;
END $$;
--> statement-breakpoint
REVOKE ALL ON FUNCTION ai_meter.reserve_attempt() FROM PUBLIC, mba_app;
--> statement-breakpoint
CREATE TRIGGER ai_day AFTER INSERT ON public.ai_call
  FOR EACH ROW EXECUTE FUNCTION ai_meter.reserve_attempt();
