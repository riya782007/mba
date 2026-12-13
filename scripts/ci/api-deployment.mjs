// Run immediately after a clean frozen install, before building the test suite.
import assert from 'node:assert/strict';
import { execSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const root = new URL('../../', import.meta.url);
const api = new URL('apps/api/', root);
const helpers = new URL('packages/testing/dist/index.js', root);
const config = JSON.parse(readFileSync(new URL('vercel.json', api), 'utf8'));
assert(!existsSync(helpers), 'Run this check on a clean checkout');
execSync(config.buildCommand, { cwd: api, stdio: 'inherit' });
assert(
  !existsSync(helpers),
  'Vercel should not compile test-only dependencies',
);
const require = createRequire(api);
assert.equal(typeof require('./api/index.js'), 'function');
