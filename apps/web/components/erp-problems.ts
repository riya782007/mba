// Plain words for the problems the ERP server reports, so a shop never sees a
// raw code. Screens with their own wording check theirs first.

type Bi = (en: string, hi: string) => string;

const WORDS: Record<string, [string, string]> = {
  NO_GST_RATE: [
    'This item has no GST rate yet. Add its HSN under Legal entities → GST rates, then try again.',
    'इस आइटम की GST दर नहीं है। कानूनी इकाई → GST दरें में इसका HSN जोड़ें, फिर कोशिश करें।',
  ],
  NO_GST_BAND: [
    'The GST rate for this HSN has no band for this price. Check it under GST rates.',
    'इस HSN की GST दर में इस कीमत का स्लैब नहीं है। GST दरें देखें।',
  ],
  AMBIGUOUS_GST_RATE: [
    'Two GST rates match this HSN. Keep one under GST rates.',
    'इस HSN से दो GST दरें मिलती हैं। GST दरें में एक रखें।',
  ],
  INVALID_HSN: [
    'The HSN code should have 4, 6 or 8 digits.',
    'HSN कोड 4, 6 या 8 अंकों का होना चाहिए।',
  ],
  GSTIN_REQUIRED: [
    'A regular GST taxpayer needs its GSTIN. Enter it, or choose composition or not registered.',
    'नियमित GST करदाता के लिए GSTIN चाहिए। इसे डालें, या कंपोज़िशन / पंजीकृत नहीं चुनें।',
  ],
  INVALID_GSTIN: [
    'That GSTIN is not valid. Check all 15 characters.',
    'यह GSTIN सही नहीं है। सभी 15 अक्षर जाँचें।',
  ],
  GSTIN_STATE_MISMATCH: [
    'The state code does not match the GSTIN.',
    'राज्य कोड GSTIN से मेल नहीं खाता।',
  ],
  STATE_REQUIRED: [
    'Enter the state code, or the GSTIN.',
    'राज्य कोड या GSTIN डालें।',
  ],
  IMMUTABLE_FIELD: [
    'The code and GSTIN cannot change after they are saved.',
    'सहेजने के बाद कोड और GSTIN नहीं बदलते।',
  ],
  GST_RATE_EXISTS: [
    'This HSN already has a rate from that date. Add the new rate from a later date.',
    'इस HSN की उस तारीख से दर पहले से है। नई दर बाद की तारीख से जोड़ें।',
  ],
  GST_BAND_INCOMPLETE: [
    'For two rates, enter both the price limit and the higher rate.',
    'दो दरों के लिए कीमत की सीमा और ऊँची दर दोनों डालें।',
  ],
  GST_BAND_NOT_HIGHER: [
    'The rate above the limit should be higher than the first rate.',
    'सीमा से ऊपर की दर पहली दर से ज़्यादा होनी चाहिए।',
  ],
  DUPLICATE: [
    'That code is already used. Pick another.',
    'यह कोड पहले से है। दूसरा चुनें।',
  ],
  RECEIPT_REFERENCE_USED: [
    'This supplier bill already has a receipt this financial year. Check the delivery before confirming a split.',
    'इस वित्तीय वर्ष में इस बिल की प्राप्ति दर्ज है। अलग खेप की पुष्टि से पहले जाँचें।',
  ],
  DUPLICATE_SKU: ['That SKU is already used.', 'यह SKU पहले से है।'],
  VERSION_CONFLICT: [
    'Someone else changed this just now. Reload and try again.',
    'किसी और ने अभी इसे बदला है। फिर से लोड करके कोशिश करें।',
  ],
  FORBIDDEN: [
    'Your role cannot do this. Ask the shop owner.',
    'आपकी भूमिका यह नहीं कर सकती। दुकान मालिक से पूछें।',
  ],
  OWNER_ONLY_UNLOCK: [
    'Only the owner can reopen a closed period.',
    'बंद अवधि केवल मालिक खोल सकते हैं।',
  ],
  PERIOD_LOCKED: [
    'That date is in a closed period. Use a later date or ask the owner.',
    'यह तारीख बंद अवधि में है। बाद की तारीख लें या मालिक से पूछें।',
  ],
  MAKER_CHECKER: [
    'Someone other than the person who made it has to approve this.',
    'इसे बनाने वाले के अलावा कोई और मंज़ूर करे।',
  ],
  ITEM_NOT_FOUND: ['That item was not found.', 'यह आइटम नहीं मिला।'],
  PICK_ITEM: [
    'More than one item matches. Pick the right one from the list.',
    'एक से ज़्यादा आइटम मिलते हैं। सूची से सही आइटम चुनें।',
  ],
  FINANCE_NOT_SET_UP: [
    'Switch on the books in the Finance tab to see this report.',
    'यह रिपोर्ट देखने के लिए फ़ाइनेंस टैब में बही-खाता चालू करें।',
  ],
  ITEM_INACTIVE: ['That item is switched off.', 'यह आइटम बंद है।'],
  STYLE_NOT_FOUND: ['That style was not found.', 'यह स्टाइल नहीं मिली।'],
  SITE_NOT_FOUND: ['That store was not found.', 'यह स्टोर नहीं मिला।'],
  SITE_INACTIVE: ['That store is switched off.', 'यह स्टोर बंद है।'],
  NOT_A_STORE: [
    'Bills are made at a store, not a warehouse.',
    'बिल स्टोर पर बनते हैं, गोदाम पर नहीं।',
  ],
  STORE_NOT_ALLOWED: [
    'You are not set up to bill at this store.',
    'आप इस स्टोर पर बिल नहीं बना सकते।',
  ],
  PRICE_ABOVE_MRP: [
    'The selling price is above the MRP.',
    'बिक्री मूल्य MRP से ज़्यादा है।',
  ],
  PRICE_ORDER: [
    'Prices should be in order: wholesale ≤ retail ≤ MRP.',
    'कीमतें क्रम में हों: थोक ≤ खुदरा ≤ MRP।',
  ],
  MANUAL_DISCOUNT_ABOVE_LIMIT: [
    'That discount is above the limit set for this store.',
    'यह छूट इस स्टोर की सीमा से ज़्यादा है।',
  ],
  INSUFFICIENT_STOCK: [
    'Not enough stock at this store.',
    'इस स्टोर पर पर्याप्त स्टॉक नहीं है।',
  ],
  EMPTY_BILL: ['Add an item first.', 'पहले कोई आइटम जोड़ें।'],
  TENDER_MISMATCH: [
    'The payments do not add up to the bill total.',
    'भुगतान बिल की कुल राशि से मेल नहीं खाते।',
  ],
  PAYMENT_MODE_NOT_ALLOWED: [
    'This store does not take that payment mode.',
    'यह स्टोर यह भुगतान तरीका नहीं लेता।',
  ],
  DAY_NOT_OPEN: [
    'Open the day at this store first.',
    'पहले इस स्टोर का दिन खोलें।',
  ],
  DAY_ALREADY_OPEN: ['The day is already open.', 'दिन पहले से खुला है।'],
  DAY_DATE_IN_FUTURE: [
    'A day can be opened for today or an earlier date, not a future one.',
    'दिन आज या पिछली तारीख के लिए खुलता है, आगे की तारीख के लिए नहीं।',
  ],
  DAY_ALREADY_CLOSED: [
    'The day is already closed at this store.',
    'इस स्टोर का दिन बंद हो चुका है।',
  ],
  BILL_DATE_IN_FUTURE: [
    'The bill date cannot be in the future.',
    'बिल की तारीख आगे की नहीं हो सकती।',
  ],
  RETURN_REASON_REQUIRED: [
    'Choose a reason for the return.',
    'वापसी का कारण चुनें।',
  ],
  RETURN_EXCEEDS_SOLD: [
    'More is being returned than was sold on that bill.',
    'उस बिल पर बिके से ज़्यादा वापस हो रहा है।',
  ],
  BILL_NOT_FOUND: ['That bill was not found.', 'यह बिल नहीं मिला।'],
  VOUCHER_NOT_FOUND: [
    'That voucher code was not found.',
    'यह वाउचर कोड नहीं मिला।',
  ],
  VOUCHER_EXPIRED: ['That voucher has expired.', 'यह वाउचर समाप्त हो चुका है।'],
  VOUCHER_BALANCE_LOW: [
    'The voucher does not have that much left.',
    'वाउचर में इतनी राशि नहीं बची है।',
  ],
  VARIANCE_NOTE_REQUIRED: [
    'The cash count is different. Add a note to explain it.',
    'नकद गिनती अलग है। कारण लिखें।',
  ],
  RATE_REQUIRED: [
    'Enter the purchase rate, or add a price list for this vendor.',
    'खरीद दर डालें, या इस विक्रेता की मूल्य सूची जोड़ें।',
  ],
  VENDOR_NOT_FOUND: ['That vendor was not found.', 'यह विक्रेता नहीं मिला।'],
  NOT_FOUND: ['That was not found.', 'यह नहीं मिला।'],
  SAVE_FAILED: [
    'Could not save. Check the internet and try again.',
    'सहेजा नहीं गया। इंटरनेट जाँचकर फिर कोशिश करें।',
  ],
  LOAD_FAILED: [
    'Could not load. Check the internet and try again.',
    'लोड नहीं हुआ। इंटरनेट जाँचकर फिर कोशिश करें।',
  ],
  RATE_LIMITED: [
    'Too many requests just now. Wait a minute and try again.',
    'अभी बहुत अनुरोध हुए। एक मिनट रुककर फिर कोशिश करें।',
  ],
};

const SHOUT = new Set([
  'GST',
  'GSTIN',
  'HSN',
  'MRP',
  'SKU',
  'PO',
  'GRC',
  'UPI',
  'PAN',
  'TDS',
  'BOM',
]);

/** True when a message is one of the server's codes, not words. */
export const isCode = (m: string) => /^[A-Z][A-Z0-9_]+$/.test(m);

/** The plain-words message for a server problem code. */
export function problemWords(code: string, bi: Bi): string {
  const w = WORDS[code];
  if (w) return bi(...w);
  if (!isCode(code)) return code;
  // A code with no wording yet still reads as a sentence.
  const words = code
    .split('_')
    .filter(Boolean)
    .map((p, i) =>
      SHOUT.has(p)
        ? p
        : i === 0
          ? p[0] + p.slice(1).toLowerCase()
          : p.toLowerCase(),
    )
    .join(' ');
  return bi(
    `${words}. If this keeps happening, contact Newvora.`,
    `${words}। बार-बार हो तो Newvora से संपर्क करें।`,
  );
}
