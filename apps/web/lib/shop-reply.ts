import { stopsOffers } from '@mba/contracts';

// Deliberately no stock, dispatch, metal purity, availability or price claims.
// The clerk can review, edit and send only inside a service window.
export function shopReply(text: string) {
  if (stopsOffers(text)) return;
  const rules = [
    [
      /\b(?:refund|exchange|repair|return|damaged|broken|cancel)\b|वापस|बदल|टूट|रिपेयर/i,
      'After-sales',
      'बिक्री के बाद',
      'Please share your bill number and a photo of the piece so we can check the next step.',
      'कृपया बिल नंबर और गहने की फ़ोटो भेजें। हम देखकर अगला कदम बताएँगे।',
    ],
    [
      /\b(?:delivery|dispatch|tracking|order|parcel|courier)\b|डिलीवरी|ऑर्डर|पार्सल/i,
      'Order',
      'ऑर्डर',
      'Please send your order or bill number so we can check its status.',
      'कृपया ऑर्डर या बिल नंबर भेजें ताकि हम स्थिति देख सकें।',
    ],
    [
      /\b(?:wholesale|bulk|dozen|moq|thok)\b|थोक|दर्जन/i,
      'Wholesale',
      'थोक',
      'Which design and how many pieces do you need? We will check the pack size and wholesale rate.',
      'कौन सा डिज़ाइन और कितने पीस चाहिए? हम पैक और थोक का दाम जाँचेंगे।',
    ],
    [
      /\b(?:ring size|size|bangles?|kada|chudi)\b|साइज़|साइज|चूड़ी|कड़ा/i,
      'Sizing',
      'माप',
      'Please share the design and the inside diameter of a well-fitting piece in millimetres.',
      'कृपया डिज़ाइन और सही फ़िट वाले गहने का अंदर का व्यास मिलीमीटर में भेजें।',
    ],
    [
      /\b(?:price|rate|cost|kitna|kitne|daam|bhav|pp)\b|कीमत|दाम|रेट|भाव|कितने/i,
      'Price',
      'दाम',
      'Please share a photo or design code and the quantity. We will confirm the current price and availability.',
      'फ़ोटो या डिज़ाइन कोड और मात्रा भेजें। हम आज का दाम और उपलब्धता बताएँगे।',
    ],
    [
      /\b(?:collection|catalog(?:ue)?|designs?|photos?|bridal|earrings?|necklace|dikhao)\b|डिज़ाइन|कैटलॉग|हार|झुमके/i,
      'Collection',
      'संग्रह',
      'Which jewellery, occasion and budget should we shortlist designs for?',
      'कौन से गहने, किस अवसर और किस बजट में दिखाएँ?',
    ],
  ] as const;
  const match = rules.find(([pattern]) => pattern.test(text));
  if (!match) return;
  const [, en, hi, english, hindi] = match;
  return { en, hi, english, hindi };
}
