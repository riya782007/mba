import { headers } from 'next/headers';
import { hasLocale } from 'next-intl';
import { getRequestConfig } from 'next-intl/server';

import en from '../messages/en.json';
import hi from '../messages/hi.json';
import { routing } from './routing';

export default getRequestConfig(async ({ locale: explicitLocale }) => {
  const requested = explicitLocale ?? (await headers()).get('x-mba-locale');
  const locale = hasLocale(routing.locales, requested)
    ? requested
    : routing.defaultLocale;
  return { locale, messages: { en, hi }[locale], timeZone: 'Asia/Kolkata' };
});
