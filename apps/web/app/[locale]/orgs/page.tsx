import { getTranslations } from 'next-intl/server';

import { AccountWorkspace } from '../../../components/account/workspace';

export async function generateMetadata() {
  const t = await getTranslations('account');
  return { title: t('orgsTitle') };
}

export default function Organizations() {
  return <AccountWorkspace page="orgs" />;
}
