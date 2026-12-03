import { getTranslations } from 'next-intl/server';

import { AccountWorkspace } from '../../../components/account/workspace';

export async function generateMetadata() {
  const t = await getTranslations('account');
  return { title: t('accountTitle') };
}

export default function Account() {
  return <AccountWorkspace page="account" />;
}
