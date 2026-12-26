import { ErpSetup } from '@/components/erp-setup';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function ErpPage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const org = (await searchParams).shop ?? '';
  return (
    <>
      <ErpSetup key={org} org={org} />
      <NewvoraCorner />
    </>
  );
}
