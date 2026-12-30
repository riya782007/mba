import { PlanDocument } from '../../../../../components/plan-document';

export const metadata = { title: 'Agreement · Newvora' };

export default async function Agreement({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const q = await searchParams;
  return <PlanDocument kind="agreement" shop={q.shop ?? ''} />;
}
