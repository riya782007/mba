import {
  MarketingRoute,
  pageMeta,
} from '../../../components/pages/marketing-route';
import { OverviewPage } from '../../../components/pages/overview-page';

export const generateMetadata = pageMeta(
  ['Overview', 'One book for labels, billing, stock, websites and WhatsApp.'],
  ['ओवरव्यू', 'लेबल, बिलिंग, स्टॉक, वेबसाइट और WhatsApp के लिए एक बही।'],
);

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return (
    <MarketingRoute locale={locale}>
      <OverviewPage locale={locale} />
    </MarketingRoute>
  );
}
