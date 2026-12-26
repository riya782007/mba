import { z } from 'zod';

const destination = z.object({
  tab: z.enum(['purchase', 'settings', 'queue', 'quick']).default('purchase'),
  counter: z
    .string()
    .trim()
    .min(1)
    .max(80)
    .regex(/^[^\p{Cc}]*$/u)
    .default('Main'),
  job: z.uuid().optional(),
});
export type LabelDestination = z.output<typeof destination>;

// This is only a view request. Print actions are always explicit and the
// Labels API resolves the shop, feature entitlement and grants on each visit.
export function labelDestination(query: unknown): LabelDestination {
  const result = destination.safeParse(query);
  if (!result.success) return { tab: 'purchase', counter: 'Main' };
  const { tab, counter, job } = result.data;
  return tab === 'queue' && job ? { tab, counter, job } : { tab, counter };
}
export function labelHref(
  locale: string,
  shop: string,
  route: z.input<typeof destination>,
) {
  const search = new URLSearchParams({ shop });
  const { tab, counter, job } = labelDestination(route);
  search.set('tab', tab);
  search.set('counter', counter);
  if (job) search.set('job', job);
  return '/' + (locale === 'hi' ? 'hi' : 'en') + '/labels?' + search.toString();
}
