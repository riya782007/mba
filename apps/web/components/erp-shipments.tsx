'use client';

import { useCallback, useEffect, useState } from 'react';

// Shipments: book a delivery challan with the shop's own Shiprocket account,
// then track it, open its label or cancel it before pickup.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Challan = { id: string; docNo: string; customer: string; date: string };
type Shipment = {
  id: string;
  awb: string | null;
  courier: string | null;
  status: 'booked' | 'in_transit' | 'delivered' | 'returned' | 'cancelled';
  tracking: string | null;
  cod: boolean;
};

const codeOf = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';

export function shipProblem(bi: Bi, code: string) {
  const t: Record<string, string> = {
    SHIPROCKET_NOT_CONNECTED: bi(
      'Connect Shiprocket first, on Setup › Stores & warehouses › Connections.',
      'पहले Shiprocket जोड़ें: सेटअप › स्टोर और गोदाम › कनेक्शन।',
    ),
    SHIPROCKET_KEYS_REFUSED: bi(
      'Shiprocket refused the saved API user. Check it under Connections.',
      'Shiprocket ने सहेजा API यूज़र नहीं माना। कनेक्शन में जाँचें।',
    ),
    SHIPROCKET_UNREACHABLE: bi(
      "Shiprocket didn't answer. Try again in a minute.",
      'Shiprocket ने जवाब नहीं दिया। एक मिनट बाद फिर कोशिश करें।',
    ),
    PICKUP_LOCATION_UNKNOWN: bi(
      'Shiprocket has no pickup address with that name. Set the name under Connections.',
      'Shiprocket में इस नाम का पिकअप पता नहीं है। कनेक्शन में नाम डालें।',
    ),
    WALLET_LOW: bi(
      'Your Shiprocket wallet is too low for this courier. Recharge it, then press Check status.',
      'इस कूरियर के लिए Shiprocket वॉलेट कम है। रिचार्ज करें, फिर स्थिति जाँचें।',
    ),
    NOT_SERVICEABLE: bi(
      'No courier serves this PIN code for this parcel.',
      'इस पार्सल के लिए इस PIN कोड पर कोई कूरियर नहीं जाता।',
    ),
    SHIPROCKET_REFUSED: bi(
      'Shiprocket turned the request down. Check the order in Shiprocket.',
      'Shiprocket ने अनुरोध नहीं माना। Shiprocket में ऑर्डर देखें।',
    ),
    NO_PHONE: bi(
      "Add the customer's mobile number first.",
      'पहले ग्राहक का मोबाइल नंबर जोड़ें।',
    ),
    ADDRESS_MISSING: bi(
      "Add the customer's address, town and PIN code first.",
      'पहले ग्राहक का पता, शहर और PIN कोड जोड़ें।',
    ),
    SHIPMENT_EXISTS: bi(
      'This challan is already booked.',
      'यह चालान पहले से बुक है।',
    ),
    NOT_CANCELLABLE: bi(
      'The courier has picked it up, so it can no longer be cancelled here.',
      'कूरियर ले जा चुका है, इसलिए यहाँ रद्द नहीं हो सकता।',
    ),
    NO_COURIER_YET: bi(
      'No courier is assigned yet. Press Check status first.',
      'अभी कोई कूरियर तय नहीं हुआ। पहले स्थिति जाँचें।',
    ),
  };
  return t[code] ?? bi('Something went wrong.', 'कुछ गलत हुआ।');
}

function statusText(bi: Bi, s: Shipment) {
  const t: Record<Shipment['status'], string> = {
    booked: s.awb
      ? bi('Booked, waiting for pickup', 'बुक, पिकअप का इंतज़ार')
      : bi('Booked, no courier yet', 'बुक, कूरियर तय नहीं'),
    in_transit: bi('On the way', 'रास्ते में'),
    delivered: bi('Delivered', 'पहुँच गया'),
    returned: bi('Coming back to you', 'वापस आ रहा है'),
    cancelled: bi('Cancelled', 'रद्द'),
  };
  return t[s.status];
}

function ChallanShipping({
  bi,
  call,
  challan,
}: {
  bi: Bi;
  call: Call;
  challan: Challan;
}) {
  const [list, setList] = useState<Shipment[]>([]);
  const [msg, say] = useState('');
  const [busy, setBusy] = useState(false);
  const load = useCallback(async () => {
    try {
      setList(
        (
          (await call({ action: 'shipments', challan: challan.id })) as {
            shipments: Shipment[];
          }
        ).shipments,
      );
    } catch {
      /* shown by the shell */
    }
  }, [call, challan.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const act = async (
    body: Record<string, unknown>,
    done: (r: Record<string, unknown>) => string,
  ) => {
    setBusy(true);
    try {
      const r = (await call(body)) as Record<string, unknown>;
      say(
        typeof r.problem === 'string' && r.problem
          ? shipProblem(bi, r.problem)
          : done(r),
      );
      await load();
    } catch (e) {
      say(shipProblem(bi, codeOf(e)));
    } finally {
      setBusy(false);
    }
  };
  const live = list.find((s) => s.status !== 'cancelled');
  return (
    <div
      className="nejCard"
      role="group"
      aria-label={bi(`Shipping ${challan.docNo}`, `${challan.docNo} की शिपिंग`)}
    >
      <h4>
        {challan.docNo} · {challan.customer}
      </h4>
      {live ? (
        <>
          <p>
            {statusText(bi, live)}
            {live.courier && ` · ${live.courier}`}
            {live.awb && ` · AWB ${live.awb}`}
            {live.tracking && ` · ${live.tracking}`}
          </p>
          <button
            type="button"
            disabled={busy}
            onClick={() =>
              void act({ action: 'shipmentTrack', id: live.id }, () =>
                bi('Status checked.', 'स्थिति जाँची गई।'),
              )
            }
          >
            {bi('Check status', 'स्थिति जाँचें')}
          </button>
          {live.awb && (
            <button
              type="button"
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  const r = (await call({
                    action: 'shipmentLabel',
                    id: live.id,
                  })) as { url: string };
                  window.open(r.url, '_blank', 'noopener');
                  say(bi('Label opened.', 'लेबल खुला।'));
                } catch (e) {
                  say(shipProblem(bi, codeOf(e)));
                } finally {
                  setBusy(false);
                }
              }}
            >
              {bi('Open label', 'लेबल खोलें')}
            </button>
          )}
          {live.status === 'booked' && (
            <button
              type="button"
              disabled={busy}
              onClick={() =>
                window.confirm(
                  bi(
                    'Cancel this shipment at Shiprocket?',
                    'Shiprocket पर यह शिपमेंट रद्द करें?',
                  ),
                ) &&
                void act({ action: 'shipmentCancel', id: live.id }, () =>
                  bi('Shipment cancelled.', 'शिपमेंट रद्द हुआ।'),
                )
              }
            >
              {bi('Cancel shipment', 'शिपमेंट रद्द करें')}
            </button>
          )}
        </>
      ) : (
        <form
          aria-label={bi('Parcel details', 'पार्सल का विवरण')}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            const n = (k: string) => Math.round(Number(f.get(k) || 0));
            void act(
              {
                action: 'shipmentBook',
                challan: challan.id,
                weightGrams: n('weight'),
                lengthCm: n('length'),
                breadthCm: n('breadth'),
                heightCm: n('height'),
                cod: f.get('cod') === 'on',
              },
              (r) =>
                r.awb
                  ? bi(
                      `Booked with ${String(r.courier ?? 'a courier')}, AWB ${String(r.awb)}. Pickup requested.`,
                      `${String(r.courier ?? 'कूरियर')} के साथ बुक, AWB ${String(r.awb)}। पिकअप माँगा गया।`,
                    )
                  : bi('Booked.', 'बुक हुआ।'),
            );
          }}
        >
          <label>
            {bi('Weight (grams)', 'वज़न (ग्राम)')}
            <input name="weight" type="number" min={10} max={100000} required />
          </label>
          <label>
            {bi('Length (cm)', 'लंबाई (सेमी)')}
            <input name="length" type="number" min={1} max={300} required />
          </label>
          <label>
            {bi('Breadth (cm)', 'चौड़ाई (सेमी)')}
            <input name="breadth" type="number" min={1} max={300} required />
          </label>
          <label>
            {bi('Height (cm)', 'ऊँचाई (सेमी)')}
            <input name="height" type="number" min={1} max={300} required />
          </label>
          <label className="posToggle">
            <input name="cod" type="checkbox" />{' '}
            {bi('Cash on delivery', 'डिलीवरी पर कैश')}
          </label>
          <small>
            {bi(
              'Shiprocket charges your Shiprocket wallet for the courier.',
              'Shiprocket कूरियर का पैसा आपके Shiprocket वॉलेट से लेता है।',
            )}
          </small>
          <button className="primary" disabled={busy}>
            {bi('Book with Shiprocket', 'Shiprocket से बुक करें')}
          </button>
        </form>
      )}
      {msg && <p role="status">{msg}</p>}
    </div>
  );
}

export function Shipments({
  bi,
  call,
  challans,
}: {
  bi: Bi;
  call: Call;
  challans: Challan[];
}) {
  const [open, setOpen] = useState('');
  const c = challans.find((x) => x.id === open);
  return (
    <section className="nejList" aria-labelledby="erp-ship-title">
      <h3 id="erp-ship-title">{bi('Ship challans', 'चालान भेजें')}</h3>
      {!challans.length && (
        <p className="erpEmpty">
          {bi('No challans yet.', 'अभी कोई चालान नहीं।')}
        </p>
      )}
      {challans.slice(0, 20).map((x) => (
        <div className="erpRow" key={x.id}>
          <b>{x.docNo}</b>
          <span>{x.customer}</span>
          <span>
            <button type="button" onClick={() => setOpen(x.id)}>
              {bi('Ship', 'भेजें')}
            </button>
          </span>
        </div>
      ))}
      {c && <ChallanShipping key={c.id} bi={bi} call={call} challan={c} />}
    </section>
  );
}
