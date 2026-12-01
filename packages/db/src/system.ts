import { z } from 'zod';

import { createScopeRunner, type Work } from './scopes';

const systemContext = z.strictObject({
  reason: z.enum(['scheduler.fan_out', 'usage.roll_up']),
});
type System = z.infer<typeof systemContext>;

export function createSystemDatabase(connectionString: string) {
  const runner = createScopeRunner(connectionString, 'mba_system');
  return {
    async withSystem<T>(context: System, work: Work<T>): Promise<T> {
      const { reason } = systemContext.parse(context);
      process.stdout.write(
        JSON.stringify({ event: 'db.withSystem', reason }) + '\n',
      );
      return runner.run({ system: true }, work);
    },
    close: runner.close,
  };
}

let shared: ReturnType<typeof createSystemDatabase> | undefined;
export function withSystem<T>(context: System, work: Work<T>): Promise<T> {
  if (!shared) {
    const url = process.env.SYSTEM_DATABASE_URL;
    if (!url) throw new Error('Missing SYSTEM_DATABASE_URL');
    shared = createSystemDatabase(url);
  }
  return shared.withSystem(context, work);
}
