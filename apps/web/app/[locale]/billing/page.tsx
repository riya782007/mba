import { Counter } from '@/components/billing';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function Billing({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const org = (await searchParams).shop ?? '';
  return (
    <>
      <Counter key={org} org={org} />
      <NewvoraCorner />
    </>
  );
}
