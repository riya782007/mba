-- Run in the dev Supabase project as the scheduler owner after provisioning the
-- worker and its Vault secrets. The named cron job can be installed repeatedly.
-- https://supabase.com/docs/guides/functions/schedule-functions
-- https://supabase.com/docs/guides/database/vault
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM vault.decrypted_secrets WHERE name = 'mba_account_job_key'
                 AND decrypted_secret ~ '^[0-9a-fA-F]{64}$')
     OR NOT EXISTS (SELECT FROM vault.decrypted_secrets WHERE name = 'mba_account_job_origin'
                    AND decrypted_secret ~ '^https://[a-z0-9.-]+$') THEN
    RAISE EXCEPTION 'Configure the worker HTTPS origin and HMAC key in Supabase Vault first';
  END IF;
END $$;

SELECT cron.schedule('mba-account-deletions', '*/5 * * * *', $job$
  WITH tick AS (
    SELECT floor(extract(epoch FROM now()))::bigint::text AS stamp,
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mba_account_job_key') AS key,
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mba_account_job_origin') AS origin,
      (SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'mba_worker_protection_bypass') AS bypass
  )
  SELECT net.http_post(
    url := origin || '/api/reconcile-accounts',
    headers := jsonb_build_object(
      'Content-Type', 'application/json',
      'x-mba-job-time', stamp,
      'x-mba-job-signature', encode(extensions.hmac(
        convert_to(E'POST\n/api/reconcile-accounts\n' || stamp, 'UTF8'), decode(key, 'hex'), 'sha256'
      ), 'hex')
    ) || jsonb_strip_nulls(jsonb_build_object('x-vercel-protection-bypass', bypass)),
    body := '{}'::jsonb,
    timeout_milliseconds := 30000
  )
  FROM tick;
$job$);
