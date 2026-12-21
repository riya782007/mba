import { App, Aspects } from 'aws-cdk-lib';
import { AwsSolutionsChecks } from 'cdk-nag';

import { auth } from './auth';
import { compute, migration } from './compute';
import { data, messaging, rotations } from './data';
import { edge, wafStack } from './edge';
import { network, registry, security, storage } from './foundation';
import { observability } from './observability';
import { readSettings } from './settings';

const app = new App();
const c = readSettings(app);
const net = network(c);
const keys = security(c);
const identity = auth(c, keys.secrets);
const buckets = storage(c, keys);
const db = data(c, net, keys);
const queues = messaging(c, keys);
const repos = registry(c);
const cluster = migration(c, net, keys, db, repos);
const services = compute(
  c,
  net,
  keys,
  db,
  repos,
  cluster,
  queues.ping,
  identity,
  queues.reports,
  buckets.exports,
);
wafStack(c);
edge(c, services.originSecret, buckets.archive, keys);
rotations(c, net, db, keys);
observability(c, keys, db.cluster, services.alb);
Aspects.of(app).add(new AwsSolutionsChecks({ reports: true }));
app.synth();
