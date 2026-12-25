'use client';

import { useState } from 'react';

// Send on WhatsApp: a bill or GST invoice from the shop's own number, using
// the keys and message template saved under Connections.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;

const codeOf = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';

export function whatsappProblem(bi: Bi, code: string) {
  const t: Record<string, string> = {
    WHATSAPP_NOT_CONNECTED: bi(
      'Connect WhatsApp first, on Setup › Stores & warehouses › Connections.',
      'पहले WhatsApp जोड़ें: सेटअप › स्टोर और गोदाम › कनेक्शन।',
    ),
    NO_PHONE: bi(
      'There is no mobile number to send to.',
      'भेजने के लिए कोई मोबाइल नंबर नहीं है।',
    ),
    ALREADY_SENT: bi(
      'Sent a moment ago. Wait two minutes before sending again.',
      'अभी भेजा गया। दोबारा भेजने से पहले दो मिनट रुकें।',
    ),
    KEYS_REFUSED: bi(
      'WhatsApp refused the saved token. Save a new one under Connections.',
      'WhatsApp ने सहेजा टोकन नहीं माना। कनेक्शन में नया सहेजें।',
    ),
    PAYMENT_METHOD_NEEDED: bi(
      'Meta needs a payment method on your WhatsApp account before it sends.',
      'भेजने से पहले Meta को आपके WhatsApp खाते पर भुगतान तरीका चाहिए।',
    ),
    NOT_AN_ALLOWED_NUMBER: bi(
      'Your WhatsApp test number can only send to numbers you added in Meta.',
      'आपका WhatsApp टेस्ट नंबर सिर्फ़ Meta में जोड़े नंबरों पर भेज सकता है।',
    ),
    TEMPLATE_REFUSED: bi(
      'Meta refused the message template. Check its name, language and its four values.',
      'Meta ने मैसेज टेम्पलेट नहीं माना। नाम, भाषा और चारों मान जाँचें।',
    ),
    NOT_ON_WHATSAPP: bi(
      'This number could not get the message. It may not be on WhatsApp.',
      'इस नंबर पर मैसेज नहीं पहुँचा। शायद यह WhatsApp पर नहीं है।',
    ),
    UNREACHABLE: bi(
      "WhatsApp didn't answer. Try again in a minute.",
      'WhatsApp ने जवाब नहीं दिया। एक मिनट बाद फिर कोशिश करें।',
    ),
    FORBIDDEN: bi(
      'Only the owner or an admin can send invoices.',
      'इनवॉइस सिर्फ़ मालिक या एडमिन भेज सकते हैं।',
    ),
  };
  return t[code] ?? bi('WhatsApp did not send it.', 'WhatsApp ने यह नहीं भेजा।');
}

export function WhatsAppButton({
  bi,
  call,
  kind,
  id,
}: {
  bi: Bi;
  call: Call;
  kind: 'bill' | 'invoice';
  id: string;
}) {
  const [msg, say] = useState('');
  const [busy, setBusy] = useState(false);
  return (
    <>
      <button
        type="button"
        disabled={busy}
        onClick={async () => {
          setBusy(true);
          try {
            const r = (await call({ action: 'whatsappSend', kind, id })) as {
              status: 'sent' | 'failed';
              problem: string | null;
              to: string;
            };
            say(
              r.status === 'sent'
                ? bi(
                    `Sent on WhatsApp to ${r.to}`,
                    `WhatsApp पर ${r.to} को भेजा`,
                  )
                : whatsappProblem(bi, r.problem ?? ''),
            );
          } catch (e) {
            say(whatsappProblem(bi, codeOf(e)));
          } finally {
            setBusy(false);
          }
        }}
      >
        {bi('Send on WhatsApp', 'WhatsApp पर भेजें')}
      </button>
      {msg && <small role="status">{msg}</small>}
    </>
  );
}
