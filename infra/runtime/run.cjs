// ECS injects fields individually so application roles never receive an administrator credential.
// https://docs.aws.amazon.com/AmazonECS/latest/developerguide/secrets-envvar-secrets-manager.html
const fs = require('node:fs');
const path = require('node:path');
const ca = '/app/infra/runtime/rds-ca.pem';
const required = ['PGHOST', 'PGUSER', 'PGPASSWORD', 'PGDATABASE'];
for (const key of required)
  if (!process.env[key]) throw new Error(`Missing ${key}`);
fs.accessSync(ca);
const url = new URL('postgresql://localhost');
url.hostname = process.env.PGHOST;
url.username = process.env.PGUSER;
url.password = process.env.PGPASSWORD;
url.pathname = process.env.PGDATABASE;
url.searchParams.set('sslmode', 'verify-full');
url.searchParams.set('sslrootcert', ca);
process.env.DATABASE_URL = url.href;
delete process.env.PGPASSWORD;
if (process.env.MBA_SYSTEM_USER || process.env.MBA_SYSTEM_PASSWORD) {
  if (!process.env.MBA_SYSTEM_USER || !process.env.MBA_SYSTEM_PASSWORD)
    throw new Error('Incomplete system database credential');
  const systemUrl = new URL(url);
  systemUrl.username = process.env.MBA_SYSTEM_USER;
  systemUrl.password = process.env.MBA_SYSTEM_PASSWORD;
  process.env.SYSTEM_DATABASE_URL = systemUrl.href;
  delete process.env.MBA_SYSTEM_USER;
  delete process.env.MBA_SYSTEM_PASSWORD;
}
const entry = path.resolve(process.argv[2]);
process.argv.splice(1, 1);
require(entry);
