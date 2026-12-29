import { type Settings, type ShopReader, shopReader } from '@mba/labels';
import { useLocale, useTranslations } from 'next-intl';
import { useState } from 'react';

import { readerName } from '../reader-name';
import { type State } from './model';

export function readerPreferences(f: FormData) {
  const primary = shopReader.parse(f.get('primaryReader'));
  return {
    readers: [
      primary,
      ...f
        .getAll('fallbackReader')
        .map((v) => shopReader.parse(v))
        .filter((p) => p !== primary),
    ],
    dashboardReader: shopReader.parse(f.get('dashboardReader')),
  };
}

export function ReaderSettings({
  config,
  state,
}: {
  config: Settings;
  state: State;
}) {
  const t = useTranslations('labels');
  const hi = useLocale() === 'hi';
  const [primary, choose] = useState(config.readers?.[0] ?? 'bedrock');
  const allowed = state.providers ?? [];
  const saved: ShopReader[] = config.readers ?? ['bedrock'];
  const choices = [
    ...new Set([
      ...saved,
      ...allowed,
      config.dashboardReader ?? 'bedrock',
      'bedrock',
    ]),
  ].filter((p): p is ShopReader => shopReader.safeParse(p).success);
  const options = choices.map((p) => (
    <option key={p} value={p}>
      {readerName(p)} ·{' '}
      {allowed.includes(p)
        ? (state.readerModels?.[p] ?? t('providers'))
        : t('why_unavailable')}
    </option>
  ));
  return (
    <section className="readerSettings" id="reader-settings" tabIndex={-1}>
      <h3>{hi ? 'AI रीडर' : 'AI readers'}</h3>
      <p>{t('consent')}</p>
      {!allowed.length && <p>{t('noKeys')}</p>}
      <div className="billGrid">
        <label>
          {hi ? 'पहला बिल रीडर' : 'First bill reader'}
          <select
            name="primaryReader"
            value={primary}
            onChange={(e) => choose(shopReader.parse(e.target.value))}
          >
            {options}
          </select>
        </label>
        <label>
          {hi ? 'डैशबोर्ड के सवाल और सारांश' : 'Dashboard questions and summaries'}
          <select
            name="dashboardReader"
            defaultValue={config.dashboardReader ?? 'bedrock'}
          >
            {options}
          </select>
        </label>
      </div>
      <p>
        {hi
          ? 'डैशबोर्ड अलग है। माँगने पर चुनी हुई सेवा को सवाल और विषय या बिक्री के आँकड़े और स्टोर कोड भेजे जाते हैं।'
          : 'The dashboard uses its own selection. On request it sends your question and topics, or report totals and store codes.'}
      </p>
      {choices.length > 1 && (
        <fieldset>
          <legend>
            {hi
              ? 'पहली कोशिश विफल हो तो इस क्रम में आज़माएँ (वैकल्पिक)'
              : 'Backup readers in order, only if reading fails (optional)'}
          </legend>
          <div className="flexLine">
            {choices
              .filter((p) => p !== primary)
              .map((p) => (
                <label className="check" key={p}>
                  <input
                    name="fallbackReader"
                    type="checkbox"
                    value={p}
                    defaultChecked={saved.slice(1).includes(p)}
                  />
                  {readerName(p)}
                  {!allowed.includes(p) ? ' · ' + t('why_unavailable') : ''}
                </label>
              ))}
          </div>
        </fieldset>
      )}
      <label className="check">
        <input type="checkbox" name="consent" defaultChecked={config.consent} />
        {t('allow')}
      </label>
      <small>
        {hi
          ? 'पहले सेटिंग्स सहेजें। सेवा दिखने का मतलब यह नहीं कि जाँच सफल रही।'
          : 'Save before testing. A listed model still needs a sample check.'}
      </small>
    </section>
  );
}
