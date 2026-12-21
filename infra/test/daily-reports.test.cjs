const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

test('daily exports are opt-in and write only new objects under configured tenant prefixes', () => {
  const config = JSON.parse(process.env.MBA_DAILY_REPORTS || '[]');
  const resources = (stack) =>
    Object.values(
      JSON.parse(
        fs.readFileSync(
          path.join(
            process.env.CDK_OUTDIR || 'cdk.out',
            'mba-' +
              (process.env.MBA_STAGE || 'dev') +
              '-' +
              stack +
              '.template.json',
          ),
          'utf8',
        ),
      ).Resources,
    );
  const schedules = resources('Messaging').filter(
    (r) =>
      r.Type === 'AWS::Scheduler::Schedule' &&
      r.Properties.Target.Input.includes('erp.daily.v1'),
  );
  const compute = resources('Compute');
  const writers = compute
    .filter((r) => r.Type === 'AWS::IAM::Policy')
    .flatMap((r) => r.Properties.PolicyDocument.Statement)
    .filter((statement) => JSON.stringify(statement).includes('erp/daily/'));
  assert.equal(schedules.length, config.length);
  assert.equal(writers.length, config.length ? 1 : 0);
  assert.equal(
    JSON.stringify(compute).includes('ERP_REPORT_QUEUE_URL'),
    config.length > 0,
  );
  for (const { orgId, userId } of config) {
    const match = schedules.find(
      (r) => JSON.parse(r.Properties.Target.Input).orgId === orgId,
    ).Properties;
    assert.equal(match.ScheduleExpressionTimezone, 'Asia/Kolkata');
    assert.equal(match.ScheduleExpression, 'cron(15 6 * * ? *)');
    assert.deepEqual(JSON.parse(match.Target.Input), {
      orgId,
      userId,
      type: 'erp.daily.v1',
      scheduledAt: '<aws.scheduler.scheduled-time>',
    });
    assert.equal(writers[0].Action, 's3:PutObject');
    assert.ok(
      JSON.stringify(writers[0].Resource).includes(
        '/erp/daily/' + orgId.toLowerCase() + '/*.json',
      ),
    );
    assert.equal(writers[0].Condition.StringEquals['s3:if-none-match'], '*');
  }
});
