import { tmpdir } from 'node:os';
import { join } from 'node:path';

export const heartbeatFile = join(tmpdir(), 'mba-worker-heartbeat');
