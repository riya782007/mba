# Daily POS reports on AWS

The optional AWS worker produces one private JSON snapshot per configured shop at 06:15 India time, covering the preceding business date. It reads posted bills and refunds, including synchronized offline bills. It never closes a till. A store without a bill or day session is omitted. An empty stores array means no activity was recorded.

Each row gives the legal entity and site codes, day status, document count, signed taxable amount, tax components, rounding, payable and count of flagged bills. Money is decimal text in integer paise to retain precision. This is a point-in-time POS summary. It excludes wholesale sales, later offline arrivals and customer details.

## Configuration and recovery

- Leave `MBA_DAILY_REPORTS` unset for the default disabled configuration. To exercise the synthesized stack locally, run the following from the repository root with dependencies installed.

  ```sh
  MBA_DAILY_REPORTS='[{"orgId":"11111111-1111-4111-8111-111111111111","userId":"22222222-2222-4222-8222-222222222222"}]' pnpm --filter @mba/infra test
  ```

- For an authorized AWS deployment, supply up to 50 distinct shop IDs and one current owner or admin user ID per shop at synthesis time. The worker uses the application role with forced tenant policies. It skips deleted or suspended shops, deleted users, revoked ERP access and users without the required membership.
- EventBridge Scheduler sends a timestamped request to a dedicated encrypted SQS queue. S3 stores snapshots under `erp/daily/<orgId>/<YYYY-MM-DD>.json` in the existing private KMS-encrypted exports bucket. Its lifecycle expires files after seven days. The worker only has conditional write access to the configured paths. No emails are sent.
- The business date is derived from the original scheduled instant. Retry failed deliveries through the report dead-letter queue after correcting access or infrastructure. The first successful snapshot wins while the object exists. Never replay an expired snapshot as an original. Check open sessions, sync flags and late arrivals in the ERP before financial close.
- This CDK stack uses its configured AWS database. A Vercel and Neon installation requires a separately verified worker connection to the same tenant database before activation. Never point a test worker at production.
