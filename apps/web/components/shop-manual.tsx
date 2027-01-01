'use client';

import { membership } from '@mba/contracts';
import { useLocale } from 'next-intl';
import { useEffect, useState } from 'react';
import type { z } from 'zod';

import { shopModules } from '../lib/shop-navigation';
import { accountRequest } from './account/client';
import { lessons } from './erp-training';

type Shop = z.infer<typeof membership>['shops'][number];
type Text = [string, string];
type Chapter = { title: Text; steps: Text[] };
type Topic = ReturnType<typeof shopModules>[number]['key'];
const chapters: Record<Topic, Chapter[]> = {
  ai_labels: [
    {
      title: [
        'Start with the label you already use',
        'जो लेबल आप पहले से लगाते हैं, उसी से शुरू करें',
      ],
      steps: [
        [
          'Labels → Settings → Copy my label → Start. Take a clear photo of one of your current labels. Newvora reads what is printed on it; nothing is saved until you press Save.',
          'लेबल → सेटिंग → मेरा लेबल कॉपी करें → शुरू करें। अपने अभी के एक लेबल की साफ़ फ़ोटो लें। Newvora उस पर छपी बातें पढ़ता है; सेव दबाने तक कुछ सेव नहीं होता।',
        ],
        [
          'Photograph two or three labels together, or add more photos: lines the same on every label are marked, the rest change per piece. The checklist at the top shows only what is still open. Size starts from your current label design: check it against one label with a ruler.',
          'दो-तीन लेबल एक साथ फ़ोटो करें, या और फ़ोटो जोड़ें: जो लाइन हर लेबल पर एक जैसी है वह चिह्नित होती है, बाकी हर पीस पर बदलती है। ऊपर की सूची सिर्फ़ बाकी बातें दिखाती है। साइज़ आपके अभी के लेबल डिज़ाइन से शुरू होता है: रूलर से एक लेबल मिलाएँ।',
        ],
        [
          'Cost code: type what each labelled piece cost you. Newvora works out your letters, and whether your code counts rupees or paise, and asks only for the letters it has not seen. Or type the whole word, letters for 1 2 3 4 5 6 7 8 9 0. Only you see it. Newvora remembers your answers for next time.',
          'कॉस्ट कोड: हर लेबल वाले पीस की लागत लिखें। Newvora आपके अक्षर निकालता है, और यह भी कि कोड रुपये में है या पैसे में, और सिर्फ़ न दिखे अक्षर पूछता है। या पूरा शब्द लिखें, 1 2 3 4 5 6 7 8 9 0 के अक्षर। सिर्फ़ आप देखते हैं। Newvora अगली बार के लिए जवाब याद रखता है।',
        ],
        [
          'Scan two or three old labels with your scanner on that screen. Billing then reads your existing stock as it is, so you do not have to re-label it.',
          'उसी स्क्रीन पर स्कैनर से दो-तीन पुराने लेबल स्कैन करें। फिर बिलिंग आपका पुराना स्टॉक वैसे ही पढ़ लेती है, दोबारा लेबल लगाने की ज़रूरत नहीं।',
        ],
        [
          'New stock from a purchase bill prints in the same design. Print one test sticker and scan it at Billing before printing a batch. Photo reading needs the owner to allow it in Shop rules; without it you fill the lines in yourself.',
          'खरीद बिल का नया स्टॉक इसी डिज़ाइन में छपता है। बैच से पहले एक टेस्ट स्टिकर छापकर बिलिंग में स्कैन करें। फ़ोटो पढ़ने के लिए मालिक दुकान नियम में अनुमति दें; बिना अनुमति लाइनें आप खुद भरें।',
        ],
      ],
    },
    {
      title: [
        'Make sure every label scans at the counter',
        'हर लेबल काउंटर पर स्कैन हो, यह पक्का करें',
      ],
      steps: [
        [
          'Print one test sticker of each size you use. Scan it at Billing: the right item, price and pieces must appear. A packet label adds the whole packet, not 1 piece.',
          'हर साइज़ का एक टेस्ट स्टिकर छापें। बिलिंग में स्कैन करें: सही आइटम, भाव और पीस आने चाहिए। पैकेट लेबल पूरा पैकेट जोड़ता है, 1 पीस नहीं।',
        ],
        [
          'If a scan fails or the code is cut at the edge, fix the margins under Align (next chapter) and scan again before printing a batch.',
          'स्कैन न हो या कोड किनारे पर कटे, तो एलाइन (अगला अध्याय) में मार्जिन सुधारें और बैच से पहले फिर स्कैन करें।',
        ],
      ],
    },
    {
      title: ['Check a purchase bill', 'खरीद बिल जाँचें'],
      steps: [
        [
          'In Purchase, try a sample first. With permission, choose a photo and crop the background. Keep headings and totals in the frame.',
          'खरीद में पहले नमूना देखें। अनुमति लेकर फ़ोटो चुनें। किनारे काटें पर शीर्षक और जोड़ रखें।',
        ],
        [
          'One photo can take several AI attempts. Each attempt counts, including retries. If the reader is unavailable, keep the bill open and type the details into Review items.',
          'एक फ़ोटो पढ़ने में कई AI प्रयास लग सकते हैं। दोबारा कोशिश भी गिनी जाती है। रीडर न चले तो बिल खुला रखें और “सामान जाँचें” में विवरण हाथ से भरें।',
        ],
        [
          'Match supplier, bill number, date, rack and row count. Compare quantities, pack sizes and totals with the original.',
          'सप्लायर, बिल नंबर, तारीख, रैक और पंक्तियाँ मिलाएँ। मात्रा, पैक साइज़ और जोड़ मूल बिल से जाँचें।',
        ],
        [
          'In Worksheet, fill missing names with a common name or article codes. Check the suggested names and markup on cost, then Apply. Only blank cells change. In Details you can check supplier matches.',
          'तालिका में खाली नाम के लिए एक नाम या आर्टिकल कोड चुनें। सुझाए नाम और लागत पर बढ़त जाँचकर लागू करें। सिर्फ़ खाली खाने भरेंगे। विवरण में सप्लायर का मिलान देखें।',
        ],
        [
          'Choose up to eight pages of one bill. Open any thumbnail to check it. Only page one can be kept. Matching numbered rows at the join are counted once. Check unnumbered repeats. Each page uses the reader and retries can use extra allowance.',
          'एक ही बिल के अधिकतम आठ पेज चुनें। पेज पर दबाकर जाँचें। सिर्फ़ पहला पेज सहेजा जा सकता है। जोड़ पर एक जैसी नंबर वाली पंक्ति एक बार गिनी जाती है। बिना नंबर की दोहराई पंक्तियाँ जाँचें। हर पेज और दोबारा कोशिश में AI कोटा लगता है।',
        ],
        [
          'For an inside and outside tag, choose 2 in Print queue. After a jam, count only complete pairs. Remove the loose tag and reprint the incomplete set. Stock stays unchanged.',
          'अंदर और बाहर के लिए प्रिंट कतार में 2 टैग चुनें। कागज़ अटके तो सिर्फ़ पूरे जोड़े गिनें। अकेला टैग हटाकर अधूरा जोड़ा फिर छापें। स्टॉक नहीं बदलेगा।',
        ],
        [
          'With the Stock plan, 📷 on a purchase row adds a photo of that piece. It goes to the piece in your catalogue when you save the bill. Drafts do not keep photos.',
          'स्टॉक प्लान में, खरीद की पंक्ति पर 📷 से उस पीस की फ़ोटो जोड़ें। बिल सेव करने पर वह कैटलॉग में उसी पीस पर लग जाती है। ड्राफ़्ट में फ़ोटो नहीं रहतीं।',
        ],
        [
          'Choose the website or trade portal before saving. Check the counts for available stock and missing prices. Add a photo for the trade sheet. Preview mode does not confirm a public listing.',
          'सेव से पहले शॉप वेबसाइट या ट्रेड पोर्टल चुनें। उपलब्ध स्टॉक और छूटे हुए दाम की गिनती देखें। थोक सूची के लिए फ़ोटो लगाएँ। पूर्वावलोकन में दिखने से सार्वजनिक लिस्टिंग की पुष्टि नहीं होती।',
        ],
        [
          'Want your own codes, like BS KN 001? Open Our codes: the supplier code and item codes are suggested from the names and you can change each one. Fill our codes puts them in the Article column and numbers carry on from your catalogue. A number the same supplier sent before keeps its old code, and two suppliers using the same number never clash. The owner can remember the codes for the next bills.',
          'अपने कोड चाहिए, जैसे BS KN 001? अपने कोड खोलें: विक्रेता कोड और आइटम कोड नाम से सुझाए जाते हैं, हर एक बदल सकते हैं। अपने कोड भरें से आर्टिकल में कोड लगते हैं और नंबर आपके कैटलॉग से आगे चलते हैं। उसी विक्रेता का पहले आया नंबर पुराना कोड रखता है, और दो विक्रेताओं का एक जैसा नंबर कभी नहीं टकराता। मालिक अगले बिलों के लिए कोड याद रख सकते हैं।',
        ],
        [
          'Bill gives one quantity but the goods came in colours? Tick the row, choose Split by colour and type "green 2, maroon 4" (Hindi works: हरा 2, मैरून 4). The counts must add up to the bill; each colour gets its own label and barcode. With photo reading on, 📷 Count from photo suggests the counts from a photo of the pieces laid out; check them before applying.',
          'बिल में एक गिनती है पर माल रंगों में आया? पंक्ति चुनें, रंग से बाँटें चुनें और "हरा 2, मैरून 4" लिखें। गिनती बिल से मिलनी चाहिए; हर रंग का अपना लेबल और बारकोड बनेगा। फ़ोटो पढ़ना चालू हो तो 📷 फ़ोटो से गिनें, फैलाकर रखे पीस की फ़ोटो से गिनती सुझाता है; लागू करने से पहले जाँचें।',
        ],
        [
          'Staff should print but not see bills? In Settings → Staff permissions tick only Print for their role. Enter the bill yourself (from your phone too), then tap Send to counter for counting. At that counter they see Bills to count under Print queue: item names, codes and quantities only, never the supplier, bill or prices. They write colours if a line came mixed and tap Counted – save & print; stock and labels use your prices. Waiting bills show under Purchase; Take back to edit reopens one.',
          'स्टाफ प्रिंट करे पर बिल न देखे? सेटिंग्स → कर्मचारी अनुमतियाँ में उनकी भूमिका के लिए केवल प्रिंट चुनें। बिल आप खुद भरें (फ़ोन से भी), फिर गिनती के लिए काउंटर भेजें दबाएँ। उस काउंटर पर प्रिंट कतार में गिनने के बिल दिखेंगे: केवल आइटम, कोड और मात्रा, सप्लायर, बिल या दाम कभी नहीं। लाइन में रंग मिले हों तो रंग लिखें और गिनती पूरी – सेव और प्रिंट दबाएँ; स्टॉक और लेबल आपके दाम से बनते हैं। बाकी बिल खरीद में दिखते हैं; बदलने के लिए वापस लें से खुल जाता है।',
        ],
        [
          'Supplier writes rates his own way (×5, or 10% less)? Open Bill costing, fill Multiply and Less %, then Apply. The bill rate is kept: "Put the bill\'s costs back" undoes it. The owner can save it for that supplier, so the next bill fills it.',
          'सप्लायर दाम अपने तरीके से लिखता है (×5 या 10% कम)? बिल लागत खोलें, गुणा और कम % भरें, फिर लागू करें। बिल का दाम बचा रहता है: “बिल की लागत वापस” से पहले जैसा हो जाता है। मालिक इसे उस सप्लायर के लिए सहेज सकते हैं, अगला बिल अपने आप भरेगा।',
        ],
        [
          'Enter moves down. Ctrl+D copies the cell above. Select row positions (1–3, 5) to change packs or copies together. To split designs, select one article and check the new codes, row count and total before saving.',
          'Enter से नीचे जाएँ। Ctrl+D से ऊपर का खाना कॉपी करें। पैक या लेबल बदलने के लिए पंक्तियाँ (1–3, 5) चुनें। डिज़ाइन बाँटने के लिए एक आर्टिकल चुनें और कोड, गिनती और जोड़ जाँचें।',
        ],
        [
          'Without a photo, use Worksheet → Paste lines. Copy item, article, quantity, cost and optional total from Excel, then select the unit. Check all rows before saving.',
          'फ़ोटो के बिना तालिका → पंक्तियाँ पेस्ट करें। Excel से नाम, आर्टिकल, मात्रा, लागत और वैकल्पिक जोड़ कॉपी करें। इकाई चुनकर सब जाँचें।',
        ],
        [
          'After a completed print, reprint one saved row from Print queue. An interrupted run needs the number of usable labels first. Never save the purchase twice.',
          'प्रिंट पूरा होने पर कतार में एक पंक्ति फिर छापें। प्रिंट बीच में रुका हो तो पहले सही निकले लेबल गिनें। खरीद दोबारा सेव न करें।',
        ],
        [
          'Review skipped rows and duplicates before saving. Zero stickers skips printing that row.',
          'सेव करने से पहले छूटी और दोहरी पंक्तियाँ जाँचें। शून्य स्टिकर वाली पंक्ति नहीं छपेगी।',
        ],
      ],
    },
    {
      title: ['Align a barcode or QR label', 'बारकोड या QR का मार्जिन मिलाएँ'],
      steps: [
        [
          'Labels → Settings → Size & printer. Choose this counter, code type, printer DPI, width, height, gap and columns.',
          'लेबल → सेटिंग → आकार और प्रिंटर में काउंटर, कोड, DPI, चौड़ाई, ऊँचाई, गैप और कॉलम चुनें।',
        ],
        [
          'For rolls, enter the smaller of roll width and printer print width in Align. If a row needs more space, reduce columns or change rolls. Never shrink a barcode to fit.',
          'रोल के लिए एलाइन में रोल और प्रिंटर की प्रिंट चौड़ाई में से छोटी चौड़ाई भरें। जगह कम हो तो कॉलम घटाएँ या रोल बदलें। बारकोड छोटा न करें।',
        ],
        [
          'For packets, set pieces per test sticker. Scan twice in a draft and check the count and rate. Two scans of a six-piece pack should show 12 pieces. Clear the draft without saving.',
          'टेस्ट स्टिकर में पैक के पीस भरें। कच्चे बिल में दो बार स्कैन करके गिनती और दाम देखें। छह पीस का पैक दो बार स्कैन करने पर 12 पीस दिखें। बिना सेव किए ड्राफ्ट हटाएँ।',
        ],
        [
          'Under Align, check the grid at 100% scale with browser margins and headers off. If the ruler is wrong, correct the driver paper size first.',
          'एलाइन में 100% पर ग्रिड देखें। ब्राउज़र मार्जिन और हेडर बंद रखें। स्केल गलत हो तो पहले ड्राइवर में पेपर आकार सुधारें।',
        ],
        [
          'Measure the shift in mm. Right and down are positive. On sheets, enter only the extra drift at the last row or column. If each row slips further, check the gap and calibrate the sensor. Scan a first and last sticker before a batch.',
          'खिसकाव mm में भरें। दायाँ और नीचे धनात्मक हैं। शीट में आखिरी पंक्ति या कॉलम का सिर्फ़ अतिरिक्त अंतर दें। हर लाइन में अंतर बढ़े तो गैप और सेंसर जाँचें। बैच से पहले पहला और आखिरी स्टिकर स्कैन करें।',
        ],
      ],
    },
    {
      title: ['Resume a stopped batch', 'रुका प्रिंट फिर शुरू करें'],
      steps: [
        [
          'Open Print queue and count the good stickers. For numbered cartons, check the last complete number.',
          'प्रिंट कतार में सही छपे स्टिकर गिनें। कार्टन पर आखिरी पूरा नंबर देखें।',
        ],
        [
          'Enter the completed count. Choose Reprint remaining and verify the first number before printing.',
          'पूरी हुई गिनती भरें। बाकी फिर छापें चुनकर पहला नंबर मिलाएँ।',
        ],
      ],
    },
  ],
  billing: [
    {
      title: ['Print a receipt that fits your roll', 'अपने रोल पर सही रसीद छापें'],
      steps: [
        [
          'When you open a bill to print, choose Paper: A4, A5, 80 mm or 58 mm. Set your receipt printer width once in Billing → Settings. On rolls the shop name, address, phone and GSTIN print one under another, centred.',
          'बिल छापते समय पेपर चुनें: A4, A5, 80 mm या 58 mm। रसीद प्रिंटर की चौड़ाई एक बार बिलिंग → सेटिंग में रखें। रोल पर दुकान का नाम, पता, फ़ोन और GSTIN एक के नीचे एक, बीच में छपते हैं।',
        ],
        [
          'Print one test bill. In the print window keep scale at 100% and margins off. If text is cut, check the paper width in the printer driver.',
          'एक टेस्ट बिल छापें। प्रिंट विंडो में स्केल 100% और मार्जिन बंद रखें। अक्षर कटें तो प्रिंटर ड्राइवर में पेपर चौड़ाई जाँचें।',
        ],
      ],
    },
    {
      title: [
        'Start billing before your stock is entered',
        'स्टॉक दर्ज करने से पहले बिलिंग शुरू करें',
      ],
      steps: [
        [
          'You can bill from day one. If an item has no stock entered yet, the bill still saves. The item shows "No rack yet" and its count goes below zero, for example "0 · short 3".',
          'आप पहले दिन से बिल बना सकते हैं। आइटम का स्टॉक दर्ज न हो तब भी बिल सेव होगा। आइटम पर "अभी रैक नहीं" दिखेगा और गिनती शून्य से नीचे जाएगी, जैसे "0 · 3 कम"।',
        ],
        [
          'Holds on estimates, backorders and online orders still need real stock, so you never promise pieces you do not have.',
          'एस्टिमेट होल्ड, बैकऑर्डर और ऑनलाइन ऑर्डर के लिए असली स्टॉक चाहिए, ताकि बिना माल का वादा न हो।',
        ],
        [
          'When the stock arrives, enter it in Catalogue and the owner settles the shortfall (see Catalogue & stock). Until then the shortfall stays visible, so nothing is lost from your count.',
          'माल आने पर कैटलॉग में दर्ज करें और मालिक कमी बराबर करें (कैटलॉग और स्टॉक देखें)। तब तक कमी दिखती रहेगी, गिनती से कुछ नहीं छूटेगा।',
        ],
      ],
    },
    {
      title: ['Use your old stickers', 'पुराने स्टिकर चलाएँ'],
      steps: [
        [
          'Open Billing → Settings → Barcode scanner. Teach the scanner with existing stickers and confirm the item, pack and rate.',
          'बिलिंग → सेटिंग → बारकोड स्कैनर में पुराने स्टिकर सिखाएँ। आइटम, पैक और भाव मिलाएँ।',
        ],
        [
          'Try another sticker from the same box. Stop on an unknown code or a rack label. Check quantities before saving.',
          'उसी बॉक्स का दूसरा स्टिकर जाँचें। अनजान कोड या रैक लेबल पर रुकें। सेव करने से पहले मात्रा देखें।',
        ],
        [
          'To link an old sticker to an item for good, open the item in Catalogue and scan the sticker into "Existing barcode / QR codes". The counter then bills it from that sticker.',
          'पुराने स्टिकर को आइटम से हमेशा के लिए जोड़ने को कैटलॉग में आइटम खोलें और स्टिकर "पुराने बारकोड / QR कोड" में स्कैन करें। फिर काउंटर उसी स्टिकर से बिल बनाएगा।',
        ],
      ],
    },
    {
      title: ['Estimate to GST invoice', 'एस्टिमेट से GST बिल'],
      steps: [
        [
          'Check Billing style and staff permissions. An estimate is a quotation. A stock hold reduces available pieces.',
          'बिलिंग का तरीका और कर्मचारी अनुमति देखें। एस्टिमेट एक कोटेशन है। होल्ड करने से उपलब्ध पीस घटते हैं।',
        ],
        [
          'Open the saved estimate. Convert only the pieces taken and verify the customer, GST, discounts and payment once.',
          'सेव एस्टिमेट खोलें। लिए गए पीस ही बिल में बदलें। ग्राहक, GST, छूट और भुगतान मिलाएँ।',
        ],
        [
          'Review the sales register and remaining hold. Record returns against the original bill.',
          'बिक्री रजिस्टर और बचा होल्ड जाँचें। वापसी मूल बिल के साथ दर्ज करें।',
        ],
      ],
    },
    {
      title: ['Offline and repeat receipts', 'ऑफ़लाइन और दोहरी रसीद'],
      steps: [
        [
          'Prepare this counter online. Keep the provisional number if the network drops.',
          'पहले यह काउंटर ऑनलाइन तैयार करें। नेटवर्क टूटे तो अस्थायी नंबर रखें।',
        ],
        [
          'Reconnect on this device and check sync and the official bill number before retrying. Keep browser storage intact until confirmed.',
          'इसी डिवाइस पर इंटरनेट जोड़ें। दोबारा बिल बनाने से पहले सिंक और पक्का नंबर जाँचें। तब तक ब्राउज़र डेटा न मिटाएँ।',
        ],
      ],
    },
  ],
  catalogue_stock: [
    {
      title: ['Write a product page with AI', 'AI से प्रोडक्ट पेज लिखें'],
      steps: [
        [
          'Open an item with a photo in Catalogue, open Edit designs and choose ✨ Write with AI. It writes a title, a one-line description and search words from the photo and your details. It needs photo reading turned on in Labels → Settings and counts toward your AI allowance.',
          'कैटलॉग में फ़ोटो वाला आइटम खोलें, डिज़ाइन बदलें खोलें और ✨ AI से लिखें चुनें। यह फ़ोटो और आपकी जानकारी से नाम, एक लाइन का विवरण और खोज शब्द लिखता है। इसके लिए लेबल → सेटिंग में फ़ोटो पढ़ना चालू हो, और यह आपकी AI सीमा में गिना जाता है।',
        ],
        [
          'Review the draft before saving. Verify composition, weight and purity from your own records. If a draft is blocked, type the details yourself. Your edits and scanned codes stay in the form.',
          'सेव से पहले ड्राफ़्ट जाँचें। धातु, वज़न और शुद्धता अपने रिकॉर्ड से मिलाएँ। ड्राफ़्ट रुक जाए तो खुद लिखें। आपके बदलाव और स्कैन किए कोड फ़ॉर्म में रहते हैं।',
        ],
      ],
    },
    {
      title: [
        'List items by scanning their own sticker',
        'आइटम के अपने स्टिकर से लिस्ट करें',
      ],
      steps: [
        [
          'In Catalogue add or open an item. Click "Existing barcode / QR codes" and scan each sticker the item already carries. Typed codes need Enter.',
          'कैटलॉग में आइटम जोड़ें या खोलें। "पुराने बारकोड / QR कोड" पर क्लिक करके आइटम पर लगे हर स्टिकर को स्कैन करें। लिखे कोड के बाद Enter दबाएँ।',
        ],
        [
          'Check the code appears as a chip, then save. Scan the same sticker at Billing to confirm it finds this item.',
          'कोड चिप में दिखे तो सेव करें। बिलिंग में वही स्टिकर स्कैन कर पक्का करें कि यही आइटम आता है।',
        ],
      ],
    },
    {
      title: [
        'Settle pieces sold before stock was entered (owner)',
        'स्टॉक से पहले बिके पीस का हिसाब (मालिक)',
      ],
      steps: [
        [
          'Enter the arrived stock on a rack as usual (Add or Import stock).',
          'आया हुआ माल हमेशा की तरह किसी रैक में दर्ज करें (जोड़ें या स्टॉक इम्पोर्ट)।',
        ],
        [
          'Open the item. The yellow box shows how many pieces are short. Choose the rack you just stocked and press "Settle shortfall".',
          'आइटम खोलें। पीले बॉक्स में दिखेगा कितने पीस कम हैं। अभी भरा रैक चुनें और "कमी बराबर करें" दबाएँ।',
        ],
        [
          'Only the owner can settle, so staff cannot hide missing pieces. Check Movements afterwards: the sale, the stock entry and the settlement are all recorded.',
          'सिर्फ़ मालिक हिसाब बराबर कर सकते हैं, ताकि स्टाफ कमी न छिपा सके। बाद में मूवमेंट देखें: बिक्री, स्टॉक एंट्री और हिसाब सब दर्ज रहते हैं।',
        ],
      ],
    },
    {
      title: ['Bring in stock and check movements', 'स्टॉक लाएँ और मूवमेंट जाँचें'],
      steps: [
        [
          'Create the rack in Inventory. In Import stock, download the template and match SKU, rack and pieces.',
          'इन्वेंटरी में रैक बनाएँ। स्टॉक इम्पोर्ट में टेम्पलेट लेकर SKU, रैक और पीस मिलाएँ।',
        ],
        [
          'Include reserved pieces in the physical count. Preview changes before posting. Opening stock is for new positions.',
          'भौतिक गिनती में रिज़र्व पीस जोड़ें। पहले बदलाव देखें। ओपनिंग स्टॉक नई जगह के लिए है।',
        ],
        [
          'Use Movements to trace a sale or return. Review prices with the live example before changing the formula.',
          'मूवमेंट में बिक्री या वापसी देखें। भाव का फ़ॉर्मूला बदलने से पहले उदाहरण जाँचें।',
        ],
      ],
    },
  ],
  website_retail: [
    {
      title: ['Share a selected collection', 'चुना हुआ कैटलॉग भेजें'],
      steps: [
        [
          'In Website, review which designs and prices are public. Check dealer access separately if enabled.',
          'वेबसाइट पर सार्वजनिक डिज़ाइन और भाव देखें। डीलर सुविधा चालू हो तो उसका एक्सेस अलग जाँचें।',
        ],
        [
          'Open the catalogue, select designs across pages and preview the share link or PDF. Check it as a visitor before sending.',
          'कैटलॉग के पन्नों से डिज़ाइन चुनें। लिंक या PDF का प्रीव्यू देखें। भेजने से पहले ग्राहक की तरह खोलकर जाँचें।',
        ],
      ],
    },
  ],
  erp: [
    {
      title: ['Set up your first store', 'पहला स्टोर तैयार करें'],
      steps: [
        [
          'Check the existing company and store before adding another. Confirm GSTIN, period, numbering and permissions.',
          'नई कंपनी या स्टोर जोड़ने से पहले मौजूदा सेटअप देखें। GSTIN, अवधि, नंबर और अनुमति जाँचें।',
        ],
        [
          'Use Find a screen to open purchasing, stock or reports. Each screen has its own How to section.',
          'स्क्रीन खोजें से खरीद, स्टॉक या रिपोर्ट खोलें। हर स्क्रीन में काम कैसे करें देखें।',
        ],
      ],
    },
    {
      title: [
        'Check staff sales and customer consent',
        'स्टाफ बिक्री और ग्राहक की सहमति',
      ],
      steps: [
        [
          'In Reports, choose a salesperson. Reconcile sales less returns and the amount before GST.',
          'रिपोर्ट में सेल्सपर्सन चुनें। वापसी घटाकर बिक्री और GST से पहले की रकम मिलाएँ।',
        ],
        [
          'Filter customers by consent before exporting for offers. Recheck the latest opt-outs before contacting anyone.',
          'ऑफ़र के लिए डाउनलोड करने से पहले सहमत ग्राहक चुनें। संपर्क से पहले हाल की मनाही जाँचें।',
        ],
      ],
    },
  ],
};

export function ShopManual() {
  const locale = useLocale(),
    hi = locale === 'hi';
  const t = (en: string, h: string) => (hi ? h : en);
  const [shops, load] = useState<Shop[]>(),
    [id, select] = useState(''),
    [initial, first] = useState(''),
    [failed, fail] = useState(false),
    [revision, retry] = useState(0);
  useEffect(() => {
    let active = true;
    const url = new URL(window.location.href);
    void accountRequest('/api/me/access')
      .then((result) => {
        if (!active) return;
        const list = membership.parse(result).shops;
        const wanted = url.searchParams.get('shop');
        load(list);
        select(
          wanted === null && list.length === 1
            ? (list[0]?.id ?? '')
            : (list.find((s) => s.id === wanted)?.id ?? ''),
        );
        first(url.searchParams.get('topic') ?? '');
        if (url.hash === '#manual')
          requestAnimationFrame(() =>
            document.getElementById('manual')?.scrollIntoView(),
          );
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [revision]);
  const shop = shops?.find((s) => s.id === id);
  return (
    <section
      id="manual"
      className="setting-section manual"
      aria-labelledby="manual-title"
    >
      <h2 id="manual-title">{t('Shop manual', 'दुकान गाइड')}</h2>
      {failed ? (
        <button
          type="button"
          className="action-secondary"
          onClick={() => {
            fail(false);
            retry((n) => n + 1);
          }}
        >
          {t('Reload access', 'एक्सेस फिर जाँचें')}
        </button>
      ) : !shops ? (
        <p role="status">{t('Checking access…', 'एक्सेस जाँच रहे हैं…')}</p>
      ) : !shops.length ? (
        <a href={'/' + locale + '/orgs'} className="text-action">
          {t('Set up your shop', 'अपनी दुकान सेट करें')}
        </a>
      ) : (
        <>
          <div className="manual-choice">
            {shops.length === 1 && shop ? (
              <strong>{shop.name}</strong>
            ) : (
              <select
                aria-label={t('Shop for manual', 'गाइड के लिए दुकान')}
                value={id}
                onChange={(e) => {
                  const next = e.target.value;
                  select(next);
                  first('');
                  const u = new URL(window.location.href);
                  u.searchParams.set('shop', next);
                  u.searchParams.delete('topic');
                  u.hash = 'manual';
                  history.replaceState(history.state, '', u);
                }}
              >
                <option value="" disabled>
                  {t('Choose your shop', 'दुकान चुनें')}
                </option>
                {shops.map((s) => (
                  <option value={s.id} key={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            )}
            {shop?.owner && (
              <a
                className="text-action"
                href={
                  '/' +
                  locale +
                  '/account/plan?shop=' +
                  encodeURIComponent(shop.id)
                }
              >
                {t('Billing, usage & terms', 'बिलिंग, उपयोग और शर्तें')}
              </a>
            )}
          </div>
          {shop && <ManualBody key={shop.id} shop={shop} initial={initial} />}
        </>
      )}
    </section>
  );
}
function ManualBody({ shop, initial }: { shop: Shop; initial: string }) {
  const locale = useLocale(),
    hi = locale === 'hi',
    n = hi ? 1 : 0;
  const [q, search] = useState('');
  const available = shopModules(shop, locale).filter((m) => m.active);
  if (shop.suspended || shop.status === 'locked' || !available.length)
    return (
      <p>
        {hi
          ? 'इस दुकान में अभी कोई सक्रिय सुविधा नहीं है।'
          : 'No active tools for this shop.'}{' '}
        {shop.owner && !shop.suspended && (
          <a
            className="text-action"
            href={'/' + locale + '/plans?shop=' + shop.id}
          >
            {hi ? 'प्लान देखें' : 'See plans'}
          </a>
        )}
      </p>
    );
  const words = q.toLowerCase().trim().split(/\s+/);
  const matched = available.flatMap((m) => {
    const list = chapters[m.key].filter((row) =>
      words.every((w) =>
        [m.titleEn, m.titleHi, ...row.title, ...row.steps.flat()]
          .join(' ')
          .toLowerCase()
          .includes(w),
      ),
    );
    const help =
      m.key === 'erp'
        ? Object.values(lessons).filter((row) =>
            words.every((w) => row.join(' ').toLowerCase().includes(w)),
          )
        : [];
    return list.length || help.length ? [{ m, list, help }] : [];
  });
  return (
    <>
      <p className="manual-note">
        {shop.status === 'trial'
          ? hi
            ? 'ट्रायल में उपलब्ध सुविधाएँ'
            : 'Included in your trial'
          : hi
            ? 'इस दुकान की सक्रिय सुविधाएँ'
            : 'Active tools for this shop'}{' '}
        ·{' '}
        {hi ? 'स्टाफ की अनुमति अलग हो सकती है।' : 'Staff permissions may differ.'}
      </p>
      <input
        type="search"
        value={q}
        onChange={(e) => search(e.target.value)}
        aria-label={hi ? 'गाइड खोजें' : 'Search manual'}
        placeholder={
          hi
            ? 'जैसे बारकोड, बिल, GST'
            : 'Search by task, e.g. barcode, return, GST'
        }
      />
      {!matched.length && (
        <p role="status">
          {hi
            ? 'इस दुकान में कोई मेल नहीं मिला।'
            : 'No matching instructions for this shop.'}
        </p>
      )}
      {matched.map(({ m, list, help }) => (
        <details
          key={m.key + Boolean(q.trim())}
          open={!!q.trim() || m.key === initial || available.length === 1}
        >
          <summary>{hi ? m.titleHi : m.titleEn}</summary>
          {m.key === 'ai_labels' && !q.trim() && (
            <a className="text-action" href={m.href + '&practice=1'}>
              {hi
                ? 'बिना स्टॉक बदले अभ्यास करें'
                : 'Try a bill without changing stock'}{' '}
              →
            </a>
          )}
          {list.map((row) => (
            <div key={row.title[0]}>
              <h3>{row.title[n]}</h3>
              <ol>
                {row.steps.map((s) => (
                  <li key={s[0]}>{s[n]}</li>
                ))}
              </ol>
            </div>
          ))}
          {!!help.length && (
            <details>
              <summary>
                {hi ? 'ERP स्क्रीन के निर्देश' : 'ERP screen instructions'} ·{' '}
                {help.length}
              </summary>
              {help.map((row) => (
                <p key={row[0]}>{row[n + 1]}</p>
              ))}
            </details>
          )}
          <a className="text-action" href={m.href}>
            {hi ? 'खोलें' : 'Open'} {hi ? m.titleHi : m.titleEn} →
          </a>
        </details>
      ))}
    </>
  );
}
