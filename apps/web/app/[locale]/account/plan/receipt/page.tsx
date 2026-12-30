import { PlanDocument } from '../../../../../components/plan-document';

export const metadata = { title: 'Receipt · Newvora' };

export default async function Receipt({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string; id?: string }>;
}) {
  const q = await searchParams;
  return <PlanDocument kind="receipt" shop={q.shop ?? ''} payment={q.id} />;
}
