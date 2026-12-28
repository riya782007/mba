import { ShopPlans } from '@/components/console';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function Plans({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const shop = (await searchParams).shop ?? '';
  return (
    <>
      <ShopPlans key={shop} shop={shop} />
      <NewvoraCorner />
    </>
  );
}
