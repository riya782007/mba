import { Dealer } from '@/components/website';
export default async function DealerPage({
  searchParams,
}: {
  searchParams: Promise<{ host?: string }>;
}) {
  const host = (await searchParams).host ?? '';
  return <Dealer host={host} key={host} />;
}
