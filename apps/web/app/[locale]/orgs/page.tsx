import { getTranslations } from 'next-intl/server';

import { AccountPanel } from '../../../components/account-panel';

export async function generateMetadata() {
  const t = await getTranslations('account');
  return { title: t('orgsTitle') };
}

export default function Organizations() {
  return <AccountPanel page="orgs" />;
}
