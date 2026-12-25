import { getTranslations } from 'next-intl/server';

import { AccountPanel } from '../../../components/account-panel';
import { NewvoraCorner } from '../../../components/newvora-corner';

export async function generateMetadata() {
  const t = await getTranslations('account');
  return { title: t('orgsTitle') };
}

export default function Organizations() {
  return (
    <>
      <AccountPanel page="orgs" />
      <NewvoraCorner />
    </>
  );
}
