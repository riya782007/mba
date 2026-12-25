import { Website } from '@/components/website';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function WebsitePage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const org = (await searchParams).shop ?? '';
  return (
    <>
      <Website key={org} org={org} api={process.env.API_ORIGIN ?? ''} />
      <NewvoraCorner />
    </>
  );
}
