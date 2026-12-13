import { setTimeout as delay } from 'node:timers/promises';

// The API claims only due rows with SKIP LOCKED. Each worker can drain a batch safely.
export async function pollDomains(signal: AbortSignal) {
  const url = process.env.WEBSITE_JOB_URL,
    key = process.env.WEBSITE_JOB_SECRET;
  if (!url || !key || key.length < 32 || new URL(url).protocol !== 'https:')
    return;
  while (!signal.aborted) {
    for (let i = 0; i < 50 && !signal.aborted; i++) {
      const response = await fetch(url, {
        method: 'POST',
        headers: { authorization: 'Bearer ' + key },
        redirect: 'error',
        signal: AbortSignal.any([signal, AbortSignal.timeout(20000)]),
      }).catch(() => null);
      if (!response?.ok || response.status !== 200) break;
      const result: unknown = await response.json().catch(() => null);
      if (
        !result ||
        typeof result !== 'object' ||
        !('processed' in result) ||
        !result.processed
      )
        break;
    }
    await delay(60000, undefined, { signal }).catch(() => undefined);
  }
}
