'use client';

import { useEffect, useState } from 'react';

import { Table } from './erp-gst';

// Shopper privacy (India's DPDP Act and Rules): the notice the counter shows
// before taking a mobile number, who answers requests, the register of
// shoppers' requests with their 90-day limit, and erasing shoppers who have
// stayed away longer than the company keeps numbers.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Kind =
  'access' | 'correction' | 'erasure' | 'withdraw' | 'grievance' | 'nominate';
type Settings = {
  notice: string;
  contact: string;
  retentionMonths: number | null;
  set: boolean;
  open: number;
  overdue: number;
  dueSoon: number;
};
type Request = {
  id: string;
  phone: string | null;
  kind: Kind;
  receivedOn: string;
  note: string | null;
  status: 'open' | 'done' | 'refused';
  outcome: string | null;
  due: string;
  daysLeft: number;
  state: 'open' | 'due_soon' | 'overdue' | 'done' | 'refused';
};
type Preview = {
  months: number;
  cutoff: string;
  due: number;
  held: number;
  sample: { phone: string; lastSeen: string }[];
};

const errorCode = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
const today = () => new Date().toISOString().slice(0, 10);

/** Saves what is held on one shopper as a JSON file, for an access request. */
export async function downloadShopperData(call: Call, phone: string) {
  const data = await call({ action: 'shopperExport', phone });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(
    new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }),
  );
  a.download = `shopper-${phone}.json`;
  a.click();
  URL.revokeObjectURL(a.href);
}

export function PrivacyCard({ bi, call }: { bi: Bi; call: Call }) {
  const [s, setS] = useState<Settings>(),
    [form, setForm] = useState({ notice: '', contact: '', months: '' }),
    [list, setList] = useState<Request[]>([]),
    [all, setAll] = useState(false),
    [add, setAdd] = useState({
      phone: '',
      kind: 'access' as Kind,
      receivedOn: today(),
      note: '',
    }),
    [closing, setClosing] = useState<{
      id: string;
      outcome: string;
      confirm: string;
    }>(),
    [preview, setPreview] = useState<Preview>(),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const KIND: Record<Kind, string> = {
    access: bi('See their data', 'अपना डेटा देखना'),
    correction: bi('Correct their data', 'डेटा सुधारना'),
    erasure: bi('Erase their data', 'डेटा मिटाना'),
    withdraw: bi('Withdraw consent', 'सहमति वापस लेना'),
    grievance: bi('Complaint', 'शिकायत'),
    nominate: bi('Name a nominee', 'नामांकित व्यक्ति'),
  };
  const STATE: Record<Request['state'], string> = {
    open: bi('Open', 'खुला'),
    due_soon: bi('Due soon', 'जल्द देय'),
    overdue: bi('Overdue', 'देर हो गई'),
    done: bi('Done', 'पूरा'),
    refused: bi('Refused', 'मना किया'),
  };
  const PROBLEM: Record<string, string> = {
    RETENTION_OFF: bi(
      'Choose how long to keep numbers first.',
      'पहले चुनें कि नंबर कितने समय रखने हैं।',
    ),
    RECEIVED_IN_FUTURE: bi(
      'The date received is in the future.',
      'मिलने की तारीख आगे की है।',
    ),
    REQUEST_CLOSED: bi(
      'This request is already closed.',
      'यह अनुरोध पहले ही बंद है।',
    ),
    CONFIRM_DOES_NOT_MATCH: bi(
      'The number typed again does not match.',
      'दोबारा लिखा नंबर मेल नहीं खाता।',
    ),
    FORBIDDEN: bi(
      'Only the owner or an admin can do this.',
      'यह केवल मालिक या एडमिन कर सकते हैं।',
    ),
  };
  const problem = (e: unknown, fallback: string) =>
    say(PROBLEM[errorCode(e)] ?? fallback);

  const load = async (showAll = all) => {
    try {
      const got = (await call({ action: 'privacy' })) as Settings;
      setS(got);
      setForm({
        notice: got.notice,
        contact: got.contact,
        months: got.retentionMonths ? String(got.retentionMonths) : '',
      });
      setList(
        (
          (await call({ action: 'shopperRequests', all: showAll })) as {
            requests: Request[];
          }
        ).requests,
      );
    } catch (e) {
      problem(e, bi('Could not load privacy', 'प्राइवेसी नहीं खुली'));
    }
  };
  useEffect(() => {
    // Load once when the card opens.
    void load(false);
  }, []);

  const act = async (f: () => Promise<void>, fallback: string) => {
    wait(true);
    say('');
    try {
      await f();
    } catch (e) {
      problem(e, fallback);
    } finally {
      wait(false);
    }
  };
  const save = () =>
    act(
      async () => {
        await call({
          action: 'privacySave',
          notice: form.notice.trim(),
          contact: form.contact.trim(),
          retentionMonths: form.months ? Number(form.months) : null,
        });
        await load();
        say(bi('Privacy settings saved', 'प्राइवेसी सेटिंग सहेजी'));
      },
      bi('Could not save the settings', 'सेटिंग नहीं सहेजी'),
    );
  const log = () =>
    act(
      async () => {
        const r = (await call({
          action: 'shopperRequest',
          phone: add.phone,
          kind: add.kind,
          receivedOn: add.receivedOn,
          ...(add.note.trim() ? { note: add.note.trim() } : {}),
        })) as { due: string };
        setAdd({ phone: '', kind: 'access', receivedOn: today(), note: '' });
        await load();
        say(
          bi(
            `Request logged. Answer by ${r.due}.`,
            `अनुरोध दर्ज हुआ। ${r.due} तक जवाब दें।`,
          ),
        );
      },
      bi('Could not log the request', 'अनुरोध दर्ज नहीं हुआ'),
    );
  const close = (r: Request, status: 'done' | 'refused') =>
    act(
      async () => {
        if (!closing) return;
        if (r.kind === 'erasure' && status === 'done' && r.phone)
          await call({
            action: 'shopperErase',
            phone: r.phone,
            confirm: closing.confirm.trim(),
            reason: closing.outcome.trim(),
            request: r.id,
          });
        else
          await call({
            action: 'shopperRequestClose',
            request: r.id,
            status,
            outcome: closing.outcome.trim(),
          });
        setClosing(undefined);
        await load();
        say(
          r.kind === 'erasure' && status === 'done'
            ? bi(
                'Shopper erased and request closed',
                'ग्राहक मिटाया और अनुरोध बंद',
              )
            : bi('Request closed', 'अनुरोध बंद'),
        );
      },
      bi('Could not close the request', 'अनुरोध बंद नहीं हुआ'),
    );
  const check = () =>
    act(
      async () => {
        setPreview(
          (await call({ action: 'shopperRetention', dryRun: true })) as Preview,
        );
      },
      bi('Could not check', 'जाँच नहीं हुई'),
    );
  const erase = () =>
    act(
      async () => {
        const r = (await call({
          action: 'shopperRetention',
          dryRun: false,
        })) as { erased: number; left: number };
        setPreview(undefined);
        await load();
        say(
          bi(
            `${r.erased} shoppers erased` +
              (r.left ? `, ${r.left} left: run again` : ''),
            `${r.erased} ग्राहक मिटाए` +
              (r.left ? `, ${r.left} बाकी: फिर चलाएँ` : ''),
          ),
        );
      },
      bi('Could not erase', 'नहीं मिटा'),
    );

  const valid = /^[6-9][0-9]{9}$/.test(add.phone);
  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Shopper privacy', 'ग्राहक प्राइवेसी')}</h3>
      <p>
        {bi(
          "India's data protection rules: tell shoppers why you take their number, answer their requests within 90 days, and don't keep numbers longer than needed. Bills stay for GST; erasing takes the number and name off them.",
          'भारत के डेटा सुरक्षा नियम: ग्राहक को बताएँ कि नंबर क्यों ले रहे हैं, उनके अनुरोध का 90 दिन में जवाब दें, और ज़रूरत से ज़्यादा समय नंबर न रखें। GST के लिए बिल रहते हैं; मिटाने पर उनसे नंबर और नाम हटता है।',
        )}
      </p>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      {s && (
        <dl className="erpImportSummary">
          <div>
            <dt>{bi('Open requests', 'खुले अनुरोध')}</dt>
            <dd>{s.open}</dd>
          </div>
          <div>
            <dt>{STATE.due_soon}</dt>
            <dd>{s.dueSoon}</dd>
          </div>
          <div>
            <dt>{STATE.overdue}</dt>
            <dd>{s.overdue}</dd>
          </div>
        </dl>
      )}
      {s && !s.set && (
        <p className="erpWarn">
          {bi(
            'Not set up yet: the counter shows a standard notice with no contact.',
            'अभी सेट नहीं: काउंटर बिना संपर्क के सामान्य सूचना दिखाता है।',
          )}
        </p>
      )}

      <details>
        <summary>{bi('Notice and contact', 'सूचना और संपर्क')}</summary>
        <label>
          <span>
            {bi(
              'Notice shown at the counter before taking a mobile number',
              'मोबाइल नंबर लेने से पहले काउंटर पर दिखने वाली सूचना',
            )}
          </span>
          <textarea
            rows={3}
            maxLength={600}
            value={form.notice}
            onChange={(e) => setForm((f) => ({ ...f, notice: e.target.value }))}
          />
        </label>
        <label>
          <span>
            {bi(
              'Who answers requests (name with email or phone)',
              'अनुरोधों का जवाब कौन देगा (नाम, ईमेल या फ़ोन)',
            )}
          </span>
          <input
            maxLength={200}
            value={form.contact}
            onChange={(e) =>
              setForm((f) => ({ ...f, contact: e.target.value }))
            }
          />
        </label>
        <label>
          <span>
            {bi('Erase shoppers not seen for', 'इतने समय से न आए ग्राहक मिटाएँ')}
          </span>
          <select
            value={form.months}
            onChange={(e) => setForm((f) => ({ ...f, months: e.target.value }))}
          >
            <option value="">{bi('Never', 'कभी नहीं')}</option>
            {[12, 24, 36, 60, 84].map((m) => (
              <option key={m} value={m}>
                {bi(`${m / 12} years`, `${m / 12} साल`)}
              </option>
            ))}
          </select>
        </label>
        <div className="erpImportActions">
          <button
            type="button"
            className="primary"
            disabled={
              busy ||
              form.notice.trim().length < 20 ||
              form.contact.trim().length < 5
            }
            onClick={() => void save()}
          >
            {bi('Save privacy settings', 'प्राइवेसी सेटिंग सहेजें')}
          </button>
        </div>
      </details>

      <details>
        <summary>{bi('Log a request', 'अनुरोध दर्ज करें')}</summary>
        <label>
          <span>{bi('Shopper mobile', 'ग्राहक मोबाइल')}</span>
          <input
            inputMode="numeric"
            maxLength={10}
            value={add.phone}
            onChange={(e) =>
              setAdd((a) => ({
                ...a,
                phone: e.target.value.replace(/\D/g, ''),
              }))
            }
          />
        </label>
        <label>
          <span>{bi('They want to', 'वे चाहते हैं')}</span>
          <select
            value={add.kind}
            onChange={(e) =>
              setAdd((a) => ({ ...a, kind: e.target.value as Kind }))
            }
          >
            {(Object.keys(KIND) as Kind[]).map((k) => (
              <option key={k} value={k}>
                {KIND[k]}
              </option>
            ))}
          </select>
        </label>
        <label>
          <span>{bi('Received on', 'मिलने की तारीख')}</span>
          <input
            type="date"
            value={add.receivedOn}
            max={today()}
            onChange={(e) =>
              setAdd((a) => ({ ...a, receivedOn: e.target.value }))
            }
          />
        </label>
        <label>
          <span>{bi('Note', 'नोट')}</span>
          <input
            maxLength={500}
            value={add.note}
            onChange={(e) => setAdd((a) => ({ ...a, note: e.target.value }))}
          />
        </label>
        <div className="erpImportActions">
          <button
            type="button"
            className="primary"
            disabled={busy || !valid}
            onClick={() => void log()}
          >
            {bi('Log request', 'अनुरोध दर्ज करें')}
          </button>
        </div>
      </details>

      <label className="posConsent">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => {
            setAll(e.target.checked);
            void load(e.target.checked);
          }}
        />
        <span>{bi('Show closed requests too', 'बंद अनुरोध भी दिखाएँ')}</span>
      </label>
      <Table
        label={bi('Shopper requests', 'ग्राहक अनुरोध')}
        head={[
          bi('Mobile', 'मोबाइल'),
          bi('Request', 'अनुरोध'),
          bi('Received', 'मिला'),
          bi('Answer by', 'जवाब की तारीख'),
          bi('Status', 'स्थिति'),
          bi('Action', 'कार्रवाई'),
        ]}
        rows={list.map((r) => [
          r.phone ?? bi('Erased', 'मिटाया गया'),
          KIND[r.kind] + (r.note ? ` · ${r.note}` : ''),
          r.receivedOn,
          r.due,
          STATE[r.state] + (r.outcome ? ` · ${r.outcome}` : ''),
          r.status !== 'open' ? (
            ''
          ) : closing?.id === r.id ? (
            <span key={r.id} className="privacyClose">
              <input
                aria-label={bi('What was done', 'क्या किया गया')}
                maxLength={500}
                value={closing.outcome}
                onChange={(e) =>
                  setClosing({ ...closing, outcome: e.target.value })
                }
              />
              {r.kind === 'erasure' && (
                <input
                  aria-label={bi(
                    'Type the mobile number again to erase',
                    'मिटाने के लिए मोबाइल नंबर दोबारा लिखें',
                  )}
                  inputMode="numeric"
                  maxLength={10}
                  value={closing.confirm}
                  onChange={(e) =>
                    setClosing({ ...closing, confirm: e.target.value })
                  }
                />
              )}
              <button
                type="button"
                disabled={
                  busy ||
                  closing.outcome.trim().length < 2 ||
                  (r.kind === 'erasure' && closing.confirm !== r.phone)
                }
                onClick={() => void close(r, 'done')}
              >
                {r.kind === 'erasure'
                  ? bi('Erase and close', 'मिटाएँ और बंद करें')
                  : bi('Mark done', 'पूरा करें')}
              </button>
              <button
                type="button"
                disabled={busy || closing.outcome.trim().length < 2}
                onClick={() => void close(r, 'refused')}
              >
                {bi('Refuse', 'मना करें')}
              </button>
            </span>
          ) : (
            <span key={r.id}>
              {r.kind === 'access' && r.phone && (
                <button
                  type="button"
                  onClick={() =>
                    void act(
                      () => downloadShopperData(call, r.phone as string),
                      bi('Could not download', 'डाउनलोड नहीं हुआ'),
                    )
                  }
                >
                  {bi('Download their data', 'उनका डेटा डाउनलोड करें')}
                </button>
              )}
              <button
                type="button"
                onClick={() =>
                  setClosing({ id: r.id, outcome: '', confirm: '' })
                }
              >
                {bi('Close', 'बंद करें')}
              </button>
            </span>
          ),
        ])}
        empty={bi('No open requests.', 'कोई खुला अनुरोध नहीं।')}
      />

      <details>
        <summary>
          {bi('Erase shoppers who stayed away', 'लंबे समय से न आए ग्राहक मिटाएँ')}
        </summary>
        <p>
          {bi(
            'Finds shoppers with no bill, consent or points since the cutoff and takes their number and name off every bill. Anyone with an open request waits. This cannot be undone.',
            'कटऑफ़ के बाद से बिना बिल, सहमति या पॉइंट वाले ग्राहक ढूँढकर हर बिल से उनका नंबर और नाम हटाता है। खुले अनुरोध वाले रुकते हैं। यह वापस नहीं होगा।',
          )}
        </p>
        <div className="erpImportActions">
          <button
            type="button"
            disabled={busy || !s?.retentionMonths}
            onClick={() => void check()}
          >
            {bi('Check who is due', 'देखें कौन मिटेगा')}
          </button>
        </div>
        {preview && (
          <>
            <p>
              {bi(
                `${preview.due} shoppers not seen since ${preview.cutoff}; ${preview.held} wait for an open request.`,
                `${preview.due} ग्राहक ${preview.cutoff} से नहीं आए; ${preview.held} खुले अनुरोध के कारण रुके।`,
              )}
            </p>
            {preview.due > 0 && (
              <button
                type="button"
                disabled={busy}
                onClick={() => void erase()}
              >
                {bi(
                  `Erase ${preview.due} shoppers`,
                  `${preview.due} ग्राहक मिटाएँ`,
                )}
              </button>
            )}
          </>
        )}
      </details>
    </section>
  );
}
