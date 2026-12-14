import { Website } from '@/components/website';
export default async function WebsitePage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const org = (await searchParams).shop ?? '';
  return <Website key={org} org={org} api={process.env.API_ORIGIN ?? ''} />;
}
