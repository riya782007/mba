import { Catalogue } from '@/components/catalogue';

import { NewvoraCorner } from '../../../components/newvora-corner';
export default async function CataloguePage({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  const org = (await searchParams).shop ?? '';
  return (
    <>
      <Catalogue key={org} org={org} />
      <NewvoraCorner />
    </>
  );
}
