import { getLocale } from 'next-intl/server';

import { NEWVORA_CONTACT } from './trader-model';

// A quiet line at the foot of each workspace screen: who made the software
// and how a shop can ask for a change made for it.
export async function NewvoraCorner() {
  const hi = (await getLocale()) === 'hi';
  return (
    <footer className="newvoraCorner">
      <span>
        {hi ? 'सॉफ़्टवेयर: ' : 'Software by '}
        <a href={NEWVORA_CONTACT.siteHref} target="_blank" rel="noopener">
          {NEWVORA_CONTACT.studio}
        </a>
      </span>
      <span>
        {hi
          ? 'अपनी दुकान के लिए कोई बदलाव चाहिए? '
          : 'Want something changed for your shop? '}
        <a href={NEWVORA_CONTACT.phoneHref}>{NEWVORA_CONTACT.phoneDisplay}</a>
        {' · '}
        <a href={NEWVORA_CONTACT.customHref}>{NEWVORA_CONTACT.email}</a>
      </span>
    </footer>
  );
}
