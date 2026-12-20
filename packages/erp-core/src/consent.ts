// Shopper consent (India's DPDP rules). Pure: the API loads the consent log
// and these rules give each shopper's current choice and the campaign list.
// A shopper with no record has not agreed: silence is never consent.

export type ConsentEvent = {
  phone: string;
  purpose: 'marketing';
  granted: boolean;
  /** ISO timestamp the choice was recorded. */
  at: string;
};

export type ConsentState = { granted: boolean; at: string };

/** The latest choice per mobile number; a later record replaces an earlier. */
export function consentByPhone(events: ConsentEvent[]) {
  const out = new Map<string, ConsentState>();
  for (const e of events) {
    const prior = out.get(e.phone);
    if (!prior || e.at >= prior.at)
      out.set(e.phone, { granted: e.granted, at: e.at });
  }
  return out;
}

/** Shoppers who may receive offers: only those whose latest choice is yes. */
export function campaignList<T extends { phone: string }>(
  shoppers: T[],
  consent: Map<string, ConsentState>,
): T[] {
  return shoppers.filter((s) => consent.get(s.phone)?.granted === true);
}
