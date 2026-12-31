import { HowPage } from '../../../components/pages/how-page';
import {
  MarketingRoute,
  pageMeta,
} from '../../../components/pages/marketing-route';

export const generateMetadata = pageMeta(
  ['How it works', 'From supplier bill to sale in six live steps.'],
  ['काम का तरीका', 'सप्लायर बिल से बिक्री तक, छह चालू कदमों में।'],
);

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return (
    <MarketingRoute locale={locale}>
      <HowPage locale={locale} />
    </MarketingRoute>
  );
}
