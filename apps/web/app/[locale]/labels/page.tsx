import { Workspace } from '@/components/labels';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function Labels({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const org = (await searchParams).shop ?? '';
  return (
    <>
      <Workspace key={org} org={org} />
      <NewvoraCorner />
    </>
  );
}
