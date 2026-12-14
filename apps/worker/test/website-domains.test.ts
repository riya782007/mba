import { afterEach, describe, expect, it, vi } from 'vitest';

import { pollDomains } from '../src/website-domains';

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('pollDomains worker', () => {
  it('does not call the API when config is missing, non-HTTPS, or secret is too short', async () => {
    const fetchSpy = vi.spyOn(globalThis, 'fetch');
    const ac = new AbortController();

    await pollDomains(ac.signal);
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.stubEnv(
      'WEBSITE_JOB_URL',
      'http://insecure.example.in/v1/jobs/website-domains',
    );
    vi.stubEnv('WEBSITE_JOB_SECRET', 'a'.repeat(32));
    await pollDomains(ac.signal);
    expect(fetchSpy).not.toHaveBeenCalled();

    vi.stubEnv(
      'WEBSITE_JOB_URL',
      'https://api.example.in/v1/jobs/website-domains',
    );
    vi.stubEnv('WEBSITE_JOB_SECRET', 'short-secret');
    await pollDomains(ac.signal);
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('drains due domain checks until processed is false and stops on abort', async () => {
    vi.stubEnv(
      'WEBSITE_JOB_URL',
      'https://api.example.in/v1/jobs/website-domains',
    );
    vi.stubEnv('WEBSITE_JOB_SECRET', 's'.repeat(32));
    const ac = new AbortController();

    let count = 0;
    const fetchSpy = vi
      .spyOn(globalThis, 'fetch')
      .mockImplementation(async () => {
        count += 1;
        if (count < 3) {
          return Response.json({ processed: true });
        }
        ac.abort();
        return Response.json({ processed: false });
      });

    await pollDomains(ac.signal);
    expect(fetchSpy).toHaveBeenCalledTimes(3);
    expect(fetchSpy).toHaveBeenCalledWith(
      'https://api.example.in/v1/jobs/website-domains',
      expect.objectContaining({
        method: 'POST',
        headers: { authorization: 'Bearer ' + 's'.repeat(32) },
        redirect: 'error',
      }),
    );
  });
});
