import { Workspace } from '@/components/labels';
import { labelDestination } from '@/components/labels/destination';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function Labels({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string; practice?: string }>;
}) {
  const query = await searchParams;
  const org = typeof query.shop === 'string' ? query.shop : '';
  const start = labelDestination(query);
  const practice = query.practice === '1' && start.tab === 'purchase';
  return (
    <>
      <Workspace
        key={JSON.stringify([org, start, practice])}
        practice={practice}
        org={org}
        start={start}
      />
      <NewvoraCorner />
    </>
  );
}
