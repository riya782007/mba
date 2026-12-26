import { NewvoraCorner } from '../../../../components/newvora-corner';
import { PlanBilling } from '../../../../components/plan-billing';

export const metadata = { title: 'Plan and billing' };

export default async function Plan({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const shop = (await searchParams).shop ?? '';
  return (
    <>
      <PlanBilling key={shop} shop={shop} />
      <NewvoraCorner />
    </>
  );
}
