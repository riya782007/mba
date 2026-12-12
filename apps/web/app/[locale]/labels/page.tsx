import { Workspace } from '@/components/labels';
export default async function Labels({
  searchParams,
}: {
  searchParams: Promise<{ shop?: string }>;
}) {
  return <Workspace org={(await searchParams).shop ?? ''} />;
}
