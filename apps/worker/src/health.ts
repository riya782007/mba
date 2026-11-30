import { stat } from 'node:fs/promises';

import { heartbeatFile } from './heartbeat';

stat(heartbeatFile)
  .then((result) => {
    // A successful long poll (including an empty result) updates mtime.
    if (Date.now() - result.mtimeMs > 90_000) process.exitCode = 1;
  })
  .catch(() => {
    process.exitCode = 1;
  });
