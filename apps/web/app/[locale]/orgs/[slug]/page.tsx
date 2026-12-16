import { getTranslations } from 'next-intl/server';

import { AccountPanel } from '../../../../components/account-panel';

export async function generateMetadata() {
  const t = await getTranslations('account');
  return { title: t('orgsTitle') };
}

export default async function OrganizationDetail({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  return <AccountPanel page="orgs" activeSlug={slug} />;
}
