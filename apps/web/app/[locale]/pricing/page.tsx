import {
  MarketingRoute,
  pageMeta,
} from '../../../components/pages/marketing-route';
import { PricingPage } from '../../../components/pages/pricing-page';

export const generateMetadata = pageMeta(
  ['Pricing', 'Monthly plans from ₹3,000, add-ons and a setup quote.'],
  ['कीमतें', '₹3,000 से मासिक प्लान, ऐड-ऑन और सेटअप दाम।'],
);

export default async function Page({
  params,
}: {
  params: Promise<{ locale: string }>;
}) {
  const { locale } = await params;
  return (
    <MarketingRoute locale={locale}>
      <PricingPage locale={locale} />
    </MarketingRoute>
  );
}
