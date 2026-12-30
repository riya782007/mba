import { useState } from 'react';

import { ManualLink } from './manual-link';

export const lessons: Record<string, [string, string, string]> = {
  dashboard: [
    'sales margin cash bikri',
    'Select a period and entity. Compare sales with margin and money owed. Ask about one figure at a time.',
    'अवधि और इकाई चुनें। बिक्री के साथ मार्जिन और बकाया देखें। एक बार में एक आँकड़ा पूछें।',
  ],
  team: [
    'staff tasks',
    'Assign a task to a colleague and link the document. Leave passwords and personal details out of notes.',
    'दस्तावेज़ जोड़कर काम किसी साथी को सौंपें। नोट में पासवर्ड या निजी जानकारी न डालें।',
  ],
  planning: [
    'season reorder dead stock maal',
    'Choose the sales window, lead time and cover. Review idle stock and incoming transfers before buying. A seasonal change is a scenario.',
    'बिक्री अवधि, डिलीवरी और कवर चुनें। खरीद से पहले रुका और आने वाला स्टॉक जाँचें। मौसम का बदलाव अनुमान है।',
  ],
  units: [
    'gstin company',
    'Confirm registration and state with your accountant before creating an entity. Use one legal entity per GSTIN.',
    'इकाई बनाने से पहले पंजीकरण और राज्य जाँचें। प्रति GSTIN एक इकाई बनाएँ।',
  ],
  sites: [
    'store warehouse sync',
    'Check the legal entity and site type. Review pending channel sales before creating another receipt.',
    'इकाई और साइट का प्रकार मिलाएँ। नई प्राप्ति से पहले लंबित बिक्री जाँचें।',
  ],
  series: [
    'invoice number',
    'Check the document type and financial year before assigning a sequence. Never reuse an issued number.',
    'क्रम देने से पहले दस्तावेज़ और वित्त वर्ष जाँचें। जारी नंबर फिर न इस्तेमाल करें।',
  ],
  locks: [
    'close period',
    'Reconcile stock, bank and GST first. Check the year and legal entity with the accountant before locking.',
    'पहले स्टॉक, बैंक और GST मिलाएँ। लॉक से पहले वर्ष और इकाई जाँचें।',
  ],
  items: [
    'product sku barcode',
    'Look up the barcode and article first. Check colour, size and unit before adding a variant.',
    'पहले बारकोड और आर्टिकल खोजें। नया वेरिएंट बनाने से पहले रंग, आकार और इकाई जाँचें।',
  ],
  vendors: [
    'supplier',
    'Check GSTIN and existing names before adding a supplier. Compare agreed rates against their effective dates.',
    'सप्लायर बनाने से पहले GSTIN और पुराने नाम देखें। लागू तारीख से दर मिलाएँ।',
  ],
  purchase: [
    'invoice bill grc po kharid',
    'Choose vendor and entity. Match the invoice to the open order, compare quantities with the actual delivery and check earlier receipts before posting.',
    'वेंडर और इकाई चुनें। बिल को ऑर्डर से मिलाएँ। दर्ज करने से पहले खेप गिनें और पुरानी प्राप्ति जाँचें।',
  ],
  transfers: [
    'move maal',
    'Check source, destination and available pieces. Send only what was dispatched and receive only what arrived.',
    'स्रोत, गंतव्य और उपलब्ध पीस जाँचें। जितना भेजा उतना ही भेजें और जितना मिला उतना ही दर्ज करें।',
  ],
  stock: [
    'inventory count ginti',
    'Count by SKU at the selected site. A full count treats omitted items as missing. Use a partial count for one rack.',
    'चुनी साइट पर SKU से गिनें। पूरी गिनती में छूटे आइटम गायब माने जाते हैं। एक रैक के लिए आंशिक गिनती करें।',
  ],
  sales: [
    'invoice challan',
    'Check buyer, GSTIN, price list and place of supply. Reconcile a return to the original invoice.',
    'खरीदार, GSTIN, दर और सप्लाई का स्थान जाँचें। वापसी को मूल बिल से मिलाएँ।',
  ],
  production: [
    'job bom wastage',
    'Select a job. Compare net material issued with the BOM including planned wastage. Check returns and unfinished goods before closing.',
    'जॉब चुनें। शुद्ध निकासी को वेस्टेज सहित BOM से मिलाएँ। बंद करने से पहले वापसी और अधूरा माल देखें।',
  ],
  promotions: [
    'discount loyalty points',
    'Review dates, minimum basket and eligibility. Check the final payable amount on a trial example.',
    'तारीख, न्यूनतम खरीद और पात्रता जाँचें। उदाहरण पर अंतिम देय रकम मिलाएँ।',
  ],
  counter: [
    'pos bill payment',
    'Confirm store and shift. Scan, check the variant and quantity, then verify tender. Check pending offline bills before retrying.',
    'स्टोर और शिफ्ट मिलाएँ। स्कैन करके वेरिएंट, मात्रा और भुगतान जाँचें। पुनः प्रयास से पहले लंबित ऑफलाइन बिल देखें।',
  ],
  day: [
    'shift close cash',
    'Count actual cash and compare digital receipts before closing. Record any discrepancy for review.',
    'बंद करने से पहले नकद गिनें और डिजिटल रसीदें मिलाएँ। अंतर दर्ज करें।',
  ],
  finance: [
    'bank card upi settlement',
    'Compare gross collections by payment mode, deduct provider fees and GST, then match the net credit to the bank statement.',
    'माध्यम के अनुसार वसूली मिलाएँ। शुल्क और GST घटाकर बैंक में जमा रकम जाँचें।',
  ],
  books: [
    'bank match',
    'Match the statement by reference, date and amount. Review unmatched or repeated lines before closing the year.',
    'रेफ़रेंस, तारीख और राशि से स्टेटमेंट मिलाएँ। वर्ष बंद करने से पहले बेमेल या दोहरी पंक्तियाँ जाँचें।',
  ],
  gst: [
    'tax itc portal',
    'Choose entity and tax month. Compare the GSTR-2B file with books. Resolve invoice-number and amount differences before reviewing ITC.',
    'इकाई और माह चुनें। GSTR-2B को खातों से मिलाएँ। ITC जाँच से पहले बिल और राशि का अंतर सुलझाएँ।',
  ],
  reports: [
    'download margin',
    'Check date, entity and site filters before comparing totals. Export only the rows you are permitted to share.',
    'योग मिलाने से पहले तारीख, इकाई और साइट जाँचें। केवल अनुमत पंक्तियाँ निर्यात करें।',
  ],
};
export function Training({
  org,
  tab,
  allowed,
  names,
  hi,
}: {
  org: string;
  tab: string;
  allowed: readonly string[];
  names: Record<string, string>;
  hi: boolean;
}) {
  const [query, setQuery] = useState(''),
    [h, select] = useState(hi);
  const words = query.toLowerCase().trim().split(/\s+/);
  const hits = allowed
    .filter(
      (k) =>
        lessons[k] &&
        words.every((w) =>
          (names[k] + ' ' + lessons[k]?.join(' ')).toLowerCase().includes(w),
        ),
    )
    .sort((a, b) => Number(b === tab) - Number(a === tab));
  return (
    <details className="tradeHelp training">
      <summary>
        {hi ? 'काम कैसे करें' : 'How to'} · {names[tab]}
      </summary>
      <div>
        <label>
          {hi ? 'प्रशिक्षण खोजें' : 'Find a task'}
          <input
            type="search"
            value={query}
            maxLength={80}
            placeholder="SKU, GST, UPI…"
            onChange={(e) => setQuery(e.target.value)}
          />
        </label>
        <button type="button" onClick={() => select(!h)}>
          {h ? 'English' : 'हिंदी'}
        </button>
      </div>
      {hits.slice(0, query.trim() ? 5 : 1).map((k) => (
        <p key={k}>
          <b>{names[k]}</b> · {lessons[k]?.[h ? 2 : 1]}
        </p>
      ))}
      <ManualLink shop={org} topic="erp" />
      {!hits.length && <p>{hi ? 'दूसरा शब्द आज़माएँ।' : 'Try another keyword.'}</p>}
    </details>
  );
}
