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

// ---- Personal data breaches (DPDP Rules, rule 7) ----

type BreachStep = 'done' | 'due' | 'late';
type Breach = {
  id: string;
  version: number;
  awareAt: string;
  summary: string;
  data: string;
  affected: number | null;
  impact: string;
  mitigation: string;
  shopperSteps: string;
  boardToldAt: string | null;
  shoppersToldAt: string | null;
  shoppersTold: number | null;
  cause: string | null;
  remedial: string | null;
  boardReportAt: string | null;
  closedAt: string | null;
  outcome: string | null;
  reportDue: string;
  hoursLeft: number;
  board: BreachStep;
  shoppers: BreachStep;
  report: BreachStep;
  state: 'open' | 'report_due' | 'overdue' | 'reported' | 'closed';
};

const when = (iso: string) =>
  new Date(iso).toLocaleString('en-IN', {
    dateStyle: 'medium',
    timeStyle: 'short',
  });
const localNow = () => {
  const d = new Date();
  d.setMinutes(d.getMinutes() - d.getTimezoneOffset());
  return d.toISOString().slice(0, 16);
};
const blankBreach = () => ({
  awareAt: localNow(),
  summary: '',
  data: '',
  affected: '',
  impact: '',
  mitigation: '',
  shopperSteps: '',
});

/** The message for each affected shopper: plain words, the five things the Rules ask for. */
export function shopperBreachMessage(bi: Bi, b: Breach, contact: string) {
  return [
    bi(
      `We are writing to tell you that some of your personal data held by our store was affected. What happened: ${b.summary}`,
      `हम बताना चाहते हैं कि हमारे स्टोर के पास आपका कुछ निजी डेटा प्रभावित हुआ है। क्या हुआ: ${b.summary}`,
    ),
    bi(`Data involved: ${b.data}.`, `कौन सा डेटा: ${b.data}।`),
    bi(
      `What it may mean for you: ${b.impact}`,
      `आप पर क्या असर हो सकता है: ${b.impact}`,
    ),
    bi(`What we have done: ${b.mitigation}`, `हमने क्या किया: ${b.mitigation}`),
    bi(
      `What you can do: ${b.shopperSteps}`,
      `आप क्या कर सकते हैं: ${b.shopperSteps}`,
    ),
    contact
      ? bi(`Questions: ${contact}.`, `सवाल हों तो: ${contact}।`)
      : bi('Questions: ask at the store.', 'सवाल हों तो: स्टोर पर पूछें।'),
  ].join('\n');
}

/** The full report for the Data Protection Board, as plain text to copy. */
export function boardBreachReport(bi: Bi, b: Breach) {
  return [
    `${bi('Found out', 'पता चला')}: ${when(b.awareAt)}`,
    `${bi('What happened', 'क्या हुआ')}: ${b.summary}`,
    `${bi('Personal data', 'निजी डेटा')}: ${b.data}`,
    `${bi('Shoppers affected', 'प्रभावित ग्राहक')}: ${b.affected ?? bi('not known yet', 'अभी पता नहीं')}`,
    `${bi('Likely effect', 'संभावित असर')}: ${b.impact}`,
    `${bi('What was done', 'क्या किया गया')}: ${b.mitigation}`,
    `${bi('Cause', 'कारण')}: ${b.cause ?? '…'}`,
    `${bi('So it does not happen again', 'दोबारा न हो, इसके लिए')}: ${b.remedial ?? '…'}`,
    `${bi('Board first told', 'बोर्ड को पहली सूचना')}: ${b.boardToldAt ? when(b.boardToldAt) : '…'}`,
    `${bi('Shoppers told', 'ग्राहकों को सूचना')}: ${b.shoppersToldAt ? `${b.shoppersTold} · ${when(b.shoppersToldAt)}` : '…'}`,
  ].join('\n');
}

export function BreachCard({ bi, call }: { bi: Bi; call: Call }) {
  const [list, setList] = useState<Breach[]>([]),
    [all, setAll] = useState(false),
    [contact, setContact] = useState(''),
    [add, setAdd] = useState(blankBreach),
    [edit, setEdit] = useState<
      Record<
        string,
        { told: string; cause: string; remedial: string; outcome: string }
      >
    >({}),
    [msg, say] = useState(''),
    [busy, wait] = useState(false);
  const STATE: Record<Breach['state'], string> = {
    open: bi('Open', 'खुला'),
    report_due: bi('Report due soon', 'रिपोर्ट जल्द देय'),
    overdue: bi('Report overdue', 'रिपोर्ट में देर'),
    reported: bi('Reported', 'रिपोर्ट भेजी'),
    closed: bi('Closed', 'बंद'),
  };
  const PROBLEM: Record<string, string> = {
    AWARE_IN_FUTURE: bi(
      'The time you found out is in the future.',
      'पता चलने का समय आगे का है।',
    ),
    BREACH_STEP_DONE: bi(
      'This step is already recorded.',
      'यह कदम पहले ही दर्ज है।',
    ),
    BREACH_CLOSED: bi('This breach is closed.', 'यह मामला बंद है।'),
    VERSION_CONFLICT: bi(
      'Someone else changed this breach; it has been reloaded.',
      'किसी और ने इसे बदला; फिर से खोला गया।',
    ),
    REPORT_NEEDS_CAUSE: bi(
      'Write the cause and the fix before sending the full report.',
      'पूरी रिपोर्ट से पहले कारण और सुधार लिखें।',
    ),
    FORBIDDEN: bi(
      'Only the owner or an admin can do this.',
      'यह केवल मालिक या एडमिन कर सकते हैं।',
    ),
  };
  const load = async (showAll = all) => {
    const got = (await call({ action: 'breaches', all: showAll })) as {
      breaches: Breach[];
    };
    setList(got.breaches);
  };
  useEffect(() => {
    void (async () => {
      try {
        await load(false);
        setContact(((await call({ action: 'privacy' })) as Settings).contact);
      } catch (e) {
        say(
          PROBLEM[errorCode(e)] ?? bi('Could not load breaches', 'मामले नहीं खुले'),
        );
      }
    })();
  }, []);
  const act = async (f: () => Promise<void>, fallback: string) => {
    wait(true);
    say('');
    try {
      await f();
    } catch (e) {
      if (errorCode(e) === 'VERSION_CONFLICT')
        await load().catch(() => undefined);
      say(PROBLEM[errorCode(e)] ?? fallback);
    } finally {
      wait(false);
    }
  };
  const draft = (id: string) =>
    edit[id] ?? { told: '', cause: '', remedial: '', outcome: '' };
  const setDraft = (id: string, patch: Partial<ReturnType<typeof draft>>) =>
    setEdit((e) => ({ ...e, [id]: { ...draft(id), ...patch } }));
  const record = () =>
    act(
      async () => {
        const r = (await call({
          action: 'breach',
          awareAt: new Date(add.awareAt).toISOString(),
          summary: add.summary.trim(),
          data: add.data.trim(),
          affected: add.affected === '' ? null : Number(add.affected),
          impact: add.impact.trim(),
          mitigation: add.mitigation.trim(),
          shopperSteps: add.shopperSteps.trim(),
        })) as { reportDue: string };
        setAdd(blankBreach());
        await load();
        say(
          bi(
            `Breach recorded. Tell the Board and the shoppers now; the full report is due by ${when(r.reportDue)}.`,
            `मामला दर्ज हुआ। अभी बोर्ड और ग्राहकों को बताएँ; पूरी रिपोर्ट ${when(r.reportDue)} तक देनी है।`,
          ),
        );
      },
      bi('Could not record the breach', 'मामला दर्ज नहीं हुआ'),
    );
  const update = (b: Breach, more: Record<string, unknown>, done: string) =>
    act(
      async () => {
        await call({
          action: 'breachUpdate',
          breach: b.id,
          version: b.version,
          ...more,
        });
        setEdit((e) =>
          Object.fromEntries(Object.entries(e).filter(([k]) => k !== b.id)),
        );
        await load();
        say(done);
      },
      bi('Could not save', 'सहेजा नहीं गया'),
    );

  const okText = (v: string, min: number) => v.trim().length >= min;
  const ready =
    add.awareAt &&
    okText(add.summary, 10) &&
    okText(add.data, 3) &&
    okText(add.impact, 5) &&
    okText(add.mitigation, 5) &&
    okText(add.shopperSteps, 5) &&
    (add.affected === '' || /^\d+$/.test(add.affected));
  const field = (
    key: Exclude<keyof ReturnType<typeof blankBreach>, 'awareAt' | 'affected'>,
    label: string,
    max: number,
  ) => (
    <label>
      <span>{label}</span>
      <textarea
        rows={2}
        maxLength={max}
        value={add[key]}
        onChange={(e) => setAdd((a) => ({ ...a, [key]: e.target.value }))}
      />
    </label>
  );
  return (
    <section className="nejCard erpImport" aria-busy={busy}>
      <h3>{bi('Data breaches', 'डेटा लीक के मामले')}</h3>
      <p>
        {bi(
          "If shoppers' data is lost, stolen or seen by someone who shouldn't see it, tell the Data Protection Board and each affected shopper without delay, and send the Board a full report within 72 hours of finding out.",
          'अगर ग्राहकों का डेटा खो जाए, चोरी हो जाए या कोई गलत व्यक्ति देख ले, तो डेटा प्रोटेक्शन बोर्ड और हर प्रभावित ग्राहक को तुरंत बताएँ, और पता चलने के 72 घंटे के अंदर बोर्ड को पूरी रिपोर्ट भेजें।',
        )}
      </p>
      <p role="status" aria-live="polite">
        {msg}
      </p>
      <details>
        <summary>{bi('Record a breach', 'मामला दर्ज करें')}</summary>
        <label>
          <span>{bi('When you found out', 'कब पता चला')}</span>
          <input
            type="datetime-local"
            value={add.awareAt}
            max={localNow()}
            onChange={(e) => setAdd((a) => ({ ...a, awareAt: e.target.value }))}
          />
        </label>
        {field(
          'summary',
          bi(
            'What happened (how, how much, when and where)',
            'क्या हुआ (कैसे, कितना, कब और कहाँ)',
          ),
          1000,
        )}
        <label>
          <span>{bi('Which personal data', 'कौन सा निजी डेटा')}</span>
          <input
            maxLength={300}
            value={add.data}
            onChange={(e) => setAdd((a) => ({ ...a, data: e.target.value }))}
          />
        </label>
        <label>
          <span>
            {bi('Shoppers affected (if known)', 'प्रभावित ग्राहक (अगर पता हो)')}
          </span>
          <input
            inputMode="numeric"
            maxLength={9}
            value={add.affected}
            onChange={(e) =>
              setAdd((a) => ({
                ...a,
                affected: e.target.value.replace(/\D/g, ''),
              }))
            }
          />
        </label>
        {field(
          'impact',
          bi('What it may mean for shoppers', 'ग्राहकों पर क्या असर हो सकता है'),
          600,
        )}
        {field(
          'mitigation',
          bi('What you have done to limit it', 'असर कम करने के लिए क्या किया'),
          600,
        )}
        {field(
          'shopperSteps',
          bi('What shoppers can do', 'ग्राहक क्या कर सकते हैं'),
          600,
        )}
        <div className="erpImportActions">
          <button
            type="button"
            className="primary"
            disabled={busy || !ready}
            onClick={() => void record()}
          >
            {bi('Record breach', 'मामला दर्ज करें')}
          </button>
        </div>
      </details>

      <label className="posConsent">
        <input
          type="checkbox"
          checked={all}
          onChange={(e) => {
            setAll(e.target.checked);
            void load(e.target.checked).catch(() => undefined);
          }}
        />
        <span>{bi('Show closed breaches', 'बंद मामले भी दिखाएँ')}</span>
      </label>
      <div role="region" aria-label={bi('Breaches', 'मामले')}>
        {list.length === 0 && (
          <p>{bi('No open breaches.', 'कोई खुला मामला नहीं।')}</p>
        )}
        {list.map((b) => {
          const d = draft(b.id);
          return (
            <article key={b.id} className="breach" aria-label={b.summary}>
              <h4>{b.summary}</h4>
              <p>
                {bi('Found out', 'पता चला')} {when(b.awareAt)} ·{' '}
                <strong
                  className={
                    b.state === 'overdue' || b.state === 'report_due'
                      ? 'erpWarn'
                      : undefined
                  }
                >
                  {STATE[b.state]}
                </strong>
                {!b.boardReportAt && !b.closedAt && (
                  <>
                    {' '}
                    ·{' '}
                    {b.hoursLeft >= 0
                      ? bi(
                          `Full report due by ${when(b.reportDue)} (${b.hoursLeft} hours left)`,
                          `पूरी रिपोर्ट ${when(b.reportDue)} तक (${b.hoursLeft} घंटे बाकी)`,
                        )
                      : bi(
                          `Full report was due by ${when(b.reportDue)}`,
                          `पूरी रिपोर्ट ${when(b.reportDue)} तक देनी थी`,
                        )}
                  </>
                )}
              </p>
              <ul>
                <li>
                  {b.boardToldAt ? (
                    bi(
                      `Board told ${when(b.boardToldAt)}`,
                      `बोर्ड को ${when(b.boardToldAt)} बताया`,
                    )
                  ) : (
                    <button
                      type="button"
                      disabled={busy || Boolean(b.closedAt)}
                      onClick={() =>
                        void update(
                          b,
                          { boardToldAt: new Date().toISOString() },
                          bi('Board told: recorded', 'बोर्ड को सूचना दर्ज'),
                        )
                      }
                    >
                      {bi('I told the Board', 'मैंने बोर्ड को बताया')}
                    </button>
                  )}
                </li>
                <li>
                  {b.shoppersToldAt ? (
                    bi(
                      `${b.shoppersTold} shoppers told ${when(b.shoppersToldAt)}`,
                      `${b.shoppersTold} ग्राहकों को ${when(b.shoppersToldAt)} बताया`,
                    )
                  ) : (
                    <span className="breachStep">
                      <label>
                        <span>
                          {bi('Shoppers told', 'कितने ग्राहकों को बताया')}
                        </span>
                        <input
                          inputMode="numeric"
                          maxLength={9}
                          value={d.told}
                          onChange={(e) =>
                            setDraft(b.id, {
                              told: e.target.value.replace(/\D/g, ''),
                            })
                          }
                        />
                      </label>
                      <button
                        type="button"
                        disabled={busy || !d.told || Boolean(b.closedAt)}
                        onClick={() =>
                          void update(
                            b,
                            {
                              shoppersToldAt: new Date().toISOString(),
                              shoppersTold: Number(d.told),
                            },
                            bi('Shoppers told: recorded', 'ग्राहकों को सूचना दर्ज'),
                          )
                        }
                      >
                        {bi('I told the shoppers', 'मैंने ग्राहकों को बताया')}
                      </button>
                    </span>
                  )}
                </li>
              </ul>
              <details>
                <summary>
                  {bi('Message for shoppers', 'ग्राहकों के लिए संदेश')}
                </summary>
                <textarea
                  readOnly
                  rows={7}
                  aria-label={bi('Message for shoppers', 'ग्राहकों के लिए संदेश')}
                  value={shopperBreachMessage(bi, b, contact)}
                />
              </details>
              <details>
                <summary>
                  {bi('Full report for the Board', 'बोर्ड के लिए पूरी रिपोर्ट')}
                </summary>
                {!b.boardReportAt && !b.closedAt && (
                  <>
                    <label>
                      <span>{bi('What caused it', 'इसका कारण')}</span>
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={d.cause}
                        onChange={(e) =>
                          setDraft(b.id, { cause: e.target.value })
                        }
                      />
                    </label>
                    <label>
                      <span>
                        {bi(
                          'What stops it happening again',
                          'दोबारा न हो, इसके लिए क्या किया',
                        )}
                      </span>
                      <textarea
                        rows={2}
                        maxLength={1000}
                        value={d.remedial}
                        onChange={(e) =>
                          setDraft(b.id, { remedial: e.target.value })
                        }
                      />
                    </label>
                  </>
                )}
                <textarea
                  readOnly
                  rows={10}
                  aria-label={bi('Report text', 'रिपोर्ट का पाठ')}
                  value={boardBreachReport(bi, {
                    ...b,
                    cause: b.cause ?? (d.cause.trim() || null),
                    remedial: b.remedial ?? (d.remedial.trim() || null),
                  })}
                />
                {b.boardReportAt ? (
                  <p>
                    {bi(
                      `Full report sent ${when(b.boardReportAt)}`,
                      `पूरी रिपोर्ट ${when(b.boardReportAt)} भेजी`,
                    )}
                  </p>
                ) : (
                  <div className="erpImportActions">
                    <button
                      type="button"
                      disabled={
                        busy ||
                        Boolean(b.closedAt) ||
                        !okText(d.cause, 5) ||
                        !okText(d.remedial, 5)
                      }
                      onClick={() =>
                        void update(
                          b,
                          {
                            cause: d.cause.trim(),
                            remedial: d.remedial.trim(),
                            boardReportAt: new Date().toISOString(),
                          },
                          bi('Full report: recorded', 'पूरी रिपोर्ट दर्ज'),
                        )
                      }
                    >
                      {bi('I sent the full report', 'मैंने पूरी रिपोर्ट भेजी')}
                    </button>
                  </div>
                )}
              </details>
              {b.closedAt ? (
                <p>
                  {bi('Closed', 'बंद')} {when(b.closedAt)}: {b.outcome}
                </p>
              ) : (
                <span className="breachStep">
                  <label>
                    <span>{bi('Outcome', 'नतीजा')}</span>
                    <input
                      maxLength={500}
                      value={d.outcome}
                      onChange={(e) =>
                        setDraft(b.id, { outcome: e.target.value })
                      }
                    />
                  </label>
                  <button
                    type="button"
                    disabled={busy || !okText(d.outcome, 2)}
                    onClick={() =>
                      void update(
                        b,
                        { outcome: d.outcome.trim() },
                        bi('Breach closed', 'मामला बंद'),
                      )
                    }
                  >
                    {bi('Close breach', 'मामला बंद करें')}
                  </button>
                </span>
              )}
            </article>
          );
        })}
      </div>
    </section>
  );
}
