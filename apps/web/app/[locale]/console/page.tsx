import { dashboard } from '@mba/contracts';
import { headers } from 'next/headers';
import { redirect } from 'next/navigation';
import { NextRequest } from 'next/server';

import { Console } from '../../../components/console';
import { authConfig } from '../../../lib/auth/config';
import { readSession } from '../../../lib/auth/cookies';
export default async function Staff() {
  const config = authConfig();
  const session = readSession(
    new NextRequest(config.web, { headers: await headers() }),
    config.key,
  );
  if (!session) redirect('/auth/login?returnTo=/console');
  const response = await fetch(config.api + '/v1/me/console', {
    headers: { authorization: 'Bearer ' + session.access },
    cache: 'no-store',
    redirect: 'error',
    signal: AbortSignal.timeout(10000),
  });
  if (response.status === 403) redirect('/orgs');
  if (response.status === 401) redirect('/auth/login?returnTo=/console');
  if (!response.ok) throw new Error('CONSOLE_UNAVAILABLE');
  return <Console data={dashboard.parse(await response.json())} />;
}
