import { redirect } from 'next/navigation';

import { ErpSetup } from '@/components/erp-setup';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function ErpPage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const org = (await searchParams).shop ?? '';
  // Without a shop there is nothing to open: send the user to pick one.
  if (!org) redirect('/orgs');
  return (
    <>
      <ErpSetup key={org} org={org} />
      <NewvoraCorner />
    </>
  );
}
