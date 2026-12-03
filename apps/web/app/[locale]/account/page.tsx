import { getTranslations } from 'next-intl/server';

import { AccountPanel } from '../../../components/account-panel';

export async function generateMetadata() {
  const t = await getTranslations('account');
  return { title: t('accountTitle') };
}

export default function Account() {
  return <AccountPanel page="account" />;
}
