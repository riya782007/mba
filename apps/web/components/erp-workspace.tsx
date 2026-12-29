'use client';

import { useCallback, useEffect, useState } from 'react';

// The shared workspace: the team's notes and tasks, each either general or
// about a bill, invoice, purchase, item, customer or supplier. Mentioning
// someone, or giving them a task, puts it under "For me" until they open it.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Kind = 'bill' | 'invoice' | 'purchase' | 'style' | 'customer' | 'vendor';
type Person = { id: string; name: string; role: string; backOffice: boolean };
type Post = {
  id: string;
  kind: 'note' | 'task';
  subject: { type: Kind; label: string } | null;
  body: string;
  by: string;
  at: string;
  assignee: string | null;
  due: string | null;
  status: 'open' | 'done' | null;
  doneBy: string | null;
  version: number;
  mentions: string[];
  unread: boolean;
};
type View = {
  posts: Post[];
  people: Person[];
  me: string;
  canWrite: boolean;
  unread: number;
  next: string | null;
};
type Filter = 'all' | 'mine' | 'open';

const codeOf = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
const BACK_OFFICE = new Set(['invoice', 'purchase', 'vendor']);

export function WorkspaceTab({
  call,
  bi,
  backOffice,
}: {
  call: Call;
  bi: Bi;
  backOffice: boolean;
}) {
  const [filter, setFilter] = useState<Filter>('all');
  const [about, setAbout] = useState<{ type: Kind; ref: string } | null>(null);
  const [v, show] = useState<View | null>(null);
  const [older, setOlder] = useState<Post[]>([]);
  const [msg, say] = useState('');
  const [busy, wait] = useState(false);
  const kinds: Record<Kind, string> = {
    bill: bi('Bill', 'बिल'),
    invoice: bi('GST invoice', 'GST इनवॉइस'),
    purchase: bi('Purchase bill', 'खरीद बिल'),
    style: bi('Item', 'आइटम'),
    customer: bi('Customer', 'ग्राहक'),
    vendor: bi('Supplier', 'सप्लायर'),
  };
  const problems: Record<string, string> = {
    SUBJECT_NOT_FOUND: bi(
      'No document with that number or code was found.',
      'इस नंबर या कोड का कोई दस्तावेज़ नहीं मिला।',
    ),
    SUBJECT_AMBIGUOUS: bi(
      'More than one document has that number. Use the full number.',
      'इस नंबर के एक से ज़्यादा दस्तावेज़ हैं। पूरा नंबर लिखें।',
    ),
    MENTION_CANNOT_SEE: bi(
      "Someone you picked can't open this document, so they can't be sent this.",
      'आपने जिसे चुना वह यह दस्तावेज़ नहीं खोल सकते, इसलिए उन्हें यह नहीं भेजा जा सकता।',
    ),
    VERSION_CONFLICT: bi(
      'Someone changed this task just now. The list has been refreshed.',
      'किसी ने अभी यह काम बदला। सूची ताज़ा कर दी गई है।',
    ),
    FORBIDDEN: bi(
      "You don't have access to that document.",
      'आपके पास उस दस्तावेज़ की अनुमति नहीं है।',
    ),
  };
  const problem = (e: unknown) =>
    problems[codeOf(e)] ??
    bi('That did not work. Please try again.', 'नहीं हुआ। फिर कोशिश करें।');

  const load = useCallback(async () => {
    try {
      const r = (await call({
        action: 'workspace',
        filter,
        ...(about ? { subject: about } : {}),
      })) as View;
      show(r);
      setOlder([]);
      if (r.unread > 0) void call({ action: 'workspaceSeen' }).catch(() => {});
    } catch (e) {
      say(problem(e));
    }
    // problem() only reads labels.
  }, [call, filter, about]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!v)
    return msg ? (
      <p className="erpWarn" role="alert">
        {msg}
      </p>
    ) : (
      <p role="status">{bi('Loading…', 'लोड हो रहा है…')}</p>
    );
  const name = (id: string | null) =>
    v.people.find((p) => p.id === id)?.name ??
    bi('Former team member', 'पूर्व सदस्य');
  const posts = [...v.posts, ...older];
  const next = older.length ? null : v.next;

  async function toggle(p: Post) {
    wait(true);
    say('');
    try {
      await call({
        action: 'workspaceTask',
        post: p.id,
        done: p.status !== 'done',
        version: p.version,
      });
    } catch (e) {
      say(problem(e));
    }
    await load();
    wait(false);
  }

  return (
    <section
      className="nejCard erpWorkspace"
      aria-label={bi('Team workspace', 'टीम वर्कस्पेस')}
    >
      <h3>{bi('Team workspace', 'टीम वर्कस्पेस')}</h3>
      <p>
        {bi(
          'Link a note or task to a document and choose who can see it.',
          'नोट या काम को दस्तावेज़ से जोड़ें और चुनें कि किसे दिखे।',
        )}
      </p>
      <div className="team-columns">
        {v.canWrite && (
          <Composer
            bi={bi}
            call={call}
            people={v.people.filter((p) => p.id !== v.me)}
            kinds={kinds}
            backOffice={backOffice}
            problem={problem}
            posted={load}
          />
        )}
        <div className="team-feed">
          <div
            className="erpWsFilters"
            role="group"
            aria-label={bi('Show', 'दिखाएँ')}
          >
            {(
              [
                ['all', bi('Everything', 'सब')],
                [
                  'mine',
                  bi('For me', 'मेरे लिए') + (v.unread ? ` (${v.unread})` : ''),
                ],
                ['open', bi('Open tasks', 'बाकी काम')],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                aria-pressed={filter === key}
                onClick={() => setFilter(key)}
              >
                {label}
              </button>
            ))}
          </div>
          {about && (
            <p role="status">
              {bi('About', 'विषय')} {kinds[about.type]} {about.ref} ·{' '}
              <button type="button" onClick={() => setAbout(null)}>
                {bi('Show all', 'सब दिखाएँ')}
              </button>
            </p>
          )}
          {msg && (
            <p className="erpWarn" role="alert">
              {msg}
            </p>
          )}
          {!posts.length && (
            <p className="team-empty">
              {filter === 'mine'
                ? bi('Nothing for you right now.', 'अभी आपके लिए कुछ नहीं है।')
                : bi('No notes or tasks yet.', 'अभी कोई नोट या काम नहीं है।')}
            </p>
          )}
          <ul className="erpWsList">
            {posts.map((p) => {
              const subject = p.subject;
              return (
                <li
                  key={p.id}
                  className={
                    'erpWsPost' +
                    (p.unread ? ' erpWsNew' : '') +
                    (p.status === 'done' ? ' erpWsDone' : '')
                  }
                >
                  <div className="erpWsHead">
                    <strong>{name(p.by)}</strong>
                    <span>
                      {new Date(p.at).toLocaleString('en-IN', {
                        dateStyle: 'medium',
                        timeStyle: 'short',
                      })}
                    </span>
                    {p.unread && (
                      <span className="erpWsBadge">{bi('New', 'नया')}</span>
                    )}
                    {subject && (
                      <button
                        type="button"
                        className="erpWsSubject"
                        onClick={() =>
                          setAbout({ type: subject.type, ref: subject.label })
                        }
                      >
                        {kinds[subject.type]} {subject.label}
                      </button>
                    )}
                  </div>
                  <p>{p.body}</p>
                  {p.mentions.length > 0 && (
                    <small>
                      {bi('For', 'किसके लिए')}: {p.mentions.map(name).join(', ')}
                    </small>
                  )}
                  {p.kind === 'task' && (
                    <div className="erpWsTask">
                      <span>
                        {p.status === 'done'
                          ? bi('Done by ', 'पूरा किया: ') + name(p.doneBy)
                          : bi('Open task', 'बाकी काम')}
                        {p.assignee &&
                          ' · ' +
                            bi('Assigned to ', 'ज़िम्मेदार: ') +
                            name(p.assignee)}
                        {p.due && ' · ' + bi('Due ', 'तारीख ') + p.due}
                      </span>
                      {v.canWrite && (
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => void toggle(p)}
                        >
                          {p.status === 'done'
                            ? bi('Reopen', 'फिर खोलें')
                            : bi('Mark done', 'पूरा हुआ')}
                        </button>
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
          {next && (
            <button
              type="button"
              onClick={async () => {
                try {
                  const r = (await call({
                    action: 'workspace',
                    filter,
                    before: next,
                    ...(about ? { subject: about } : {}),
                  })) as View;
                  setOlder(r.posts);
                } catch (e) {
                  say(problem(e));
                }
              }}
            >
              {bi('Show older', 'पुराने दिखाएँ')}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}

function Composer({
  bi,
  call,
  people,
  kinds,
  backOffice,
  problem,
  posted,
}: {
  bi: Bi;
  call: Call;
  people: Person[];
  kinds: Record<Kind, string>;
  backOffice: boolean;
  problem: (e: unknown) => string;
  posted: () => Promise<void>;
}) {
  const [kind, setKind] = useState<'note' | 'task'>('note');
  const [body, setBody] = useState('');
  const [type, setType] = useState<Kind | ''>('');
  const [ref, setRef] = useState('');
  const [mentions, setMentions] = useState<string[]>([]);
  const [assignee, setAssignee] = useState('');
  const [due, setDue] = useState('');
  const [msg, say] = useState('');
  const [busy, wait] = useState(false);
  // Counter staff can't open back-office documents, so they aren't offered
  // when the document is one.
  const reachable = people.filter(
    (p) => p.backOffice || !type || !BACK_OFFICE.has(type),
  );
  const types = (Object.keys(kinds) as Kind[]).filter(
    (k) => backOffice || !BACK_OFFICE.has(k),
  );
  return (
    <form
      className="erpWsCompose"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!body.trim()) return;
        wait(true);
        say('');
        try {
          await call({
            action: 'workspacePost',
            kind,
            body,
            mentions: mentions.filter((m) => reachable.some((p) => p.id === m)),
            ...(type && ref.trim()
              ? { subject: { type, ref: ref.trim() } }
              : {}),
            ...(kind === 'task' && assignee ? { assignee } : {}),
            ...(kind === 'task' && due ? { due } : {}),
          });
          setBody('');
          setRef('');
          setType('');
          setMentions([]);
          setAssignee('');
          setDue('');
          await posted();
        } catch (err) {
          say(problem(err));
        } finally {
          wait(false);
        }
      }}
    >
      <fieldset className="erpWsKind">
        <legend>{bi('Type', 'प्रकार')}</legend>
        <label>
          <input
            type="radio"
            name="wsKind"
            checked={kind === 'note'}
            onChange={() => setKind('note')}
          />
          {bi('Note', 'नोट')}
        </label>
        <label>
          <input
            type="radio"
            name="wsKind"
            checked={kind === 'task'}
            onChange={() => setKind('task')}
          />
          {bi('Task', 'काम')}
        </label>
      </fieldset>
      <label>
        {bi('Message', 'संदेश')}
        <textarea
          value={body}
          maxLength={2000}
          rows={3}
          onChange={(e) => setBody(e.target.value)}
        />
      </label>
      <div className="erpWsRow">
        <label>
          {bi('About', 'किस बारे में')}
          <select
            value={type}
            onChange={(e) => setType(e.target.value as Kind | '')}
          >
            <option value="">{bi('Nothing in particular', 'सामान्य')}</option>
            {types.map((k) => (
              <option key={k} value={k}>
                {kinds[k]}
              </option>
            ))}
          </select>
        </label>
        {type && (
          <label>
            {bi('Number or code', 'नंबर या कोड')}
            <input
              value={ref}
              maxLength={24}
              onChange={(e) => setRef(e.target.value)}
            />
          </label>
        )}
      </div>
      {kind === 'task' && (
        <div className="erpWsRow">
          <label>
            {bi('Assign to', 'किसे सौंपें')}
            <select
              value={assignee}
              onChange={(e) => setAssignee(e.target.value)}
            >
              <option value="">{bi('Anyone', 'कोई भी')}</option>
              {reachable.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </label>
          <label>
            {bi('Due', 'तारीख')}
            <input
              type="date"
              value={due}
              onChange={(e) => setDue(e.target.value)}
            />
          </label>
        </div>
      )}
      {reachable.length > 0 && (
        <fieldset className="erpWsPeople">
          <legend>{bi('Let them know', 'इन्हें बताएँ')}</legend>
          {reachable.map((p) => (
            <label key={p.id}>
              <input
                type="checkbox"
                checked={mentions.includes(p.id)}
                onChange={(e) =>
                  setMentions(
                    e.target.checked
                      ? [...mentions, p.id]
                      : mentions.filter((m) => m !== p.id),
                  )
                }
              />
              {p.name}
            </label>
          ))}
        </fieldset>
      )}
      {msg && (
        <p className="erpWarn" role="alert">
          {msg}
        </p>
      )}
      <button className="primary" disabled={busy || !body.trim()}>
        {kind === 'task'
          ? bi('Add task', 'काम जोड़ें')
          : bi('Post note', 'नोट लिखें')}
      </button>
    </form>
  );
}

// Team notes on one document, shown on the screen where it is used: the
// notes already written about it, and a short form to add one and tell
// people about it.
export function DocNotes({
  call,
  bi,
  type,
  docRef,
}: {
  call: Call;
  bi: Bi;
  type: Kind;
  docRef: string;
}) {
  const [v, show] = useState<View | null>(null);
  const [body, setBody] = useState('');
  const [tell, setTell] = useState<string[]>([]);
  const [msg, say] = useState('');
  const [busy, wait] = useState(false);
  const subject = { type, ref: docRef };
  const load = useCallback(async () => {
    try {
      show(
        (await call({
          action: 'workspace',
          subject: { type, ref: docRef },
        })) as View,
      );
    } catch {
      say(
        bi(
          "Team notes couldn't be loaded. Please try again.",
          'टीम नोट लोड नहीं हुए। फिर कोशिश करें।',
        ),
      );
    }
    // bi only picks a label.
  }, [call, type, docRef]);
  useEffect(() => {
    void load();
  }, [load]);
  const name = (id: string | null) =>
    v?.people.find((p) => p.id === id)?.name ??
    bi('Former team member', 'पूर्व सदस्य');
  const people = (v?.people ?? []).filter(
    (p) => p.id !== v?.me && (p.backOffice || !BACK_OFFICE.has(type)),
  );
  const title = bi('Team notes on ', 'टीम नोट: ') + docRef;
  return (
    <section className="erpDocNotes" aria-label={title}>
      <h4>{title}</h4>
      {!v && !msg && <p role="status">{bi('Loading…', 'लोड हो रहा है…')}</p>}
      {v && !v.posts.length && <p>{bi('No notes yet.', 'अभी कोई नोट नहीं।')}</p>}
      {v && v.posts.length > 0 && (
        <ul className="erpWsList">
          {v.posts.map((p) => (
            <li
              key={p.id}
              className={
                'erpWsPost' + (p.status === 'done' ? ' erpWsDone' : '')
              }
            >
              <div className="erpWsHead">
                <strong>{name(p.by)}</strong>
                <span>
                  {new Date(p.at).toLocaleString('en-IN', {
                    dateStyle: 'medium',
                    timeStyle: 'short',
                  })}
                </span>
                {p.kind === 'task' && (
                  <span>
                    {p.status === 'done'
                      ? bi('Task done', 'काम पूरा')
                      : bi('Open task', 'बाकी काम')}
                  </span>
                )}
              </div>
              <p>{p.body}</p>
            </li>
          ))}
        </ul>
      )}
      {v?.canWrite && (
        <form
          className="erpWsCompose"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!body.trim()) return;
            wait(true);
            say('');
            try {
              await call({
                action: 'workspacePost',
                kind: 'note',
                subject,
                body,
                mentions: tell.filter((t) => people.some((p) => p.id === t)),
              });
              setBody('');
              setTell([]);
              await load();
            } catch {
              say(
                bi(
                  "The note wasn't saved. Please try again.",
                  'नोट सेव नहीं हुआ। फिर कोशिश करें।',
                ),
              );
            } finally {
              wait(false);
            }
          }}
        >
          <label>
            {bi('Add a note', 'नोट जोड़ें')}
            <textarea
              value={body}
              rows={2}
              maxLength={2000}
              onChange={(e) => setBody(e.target.value)}
            />
          </label>
          {people.length > 0 && (
            <fieldset className="erpWsPeople">
              <legend>{bi('Let them know', 'इन्हें बताएँ')}</legend>
              {people.map((p) => (
                <label key={p.id}>
                  <input
                    type="checkbox"
                    checked={tell.includes(p.id)}
                    onChange={(e) =>
                      setTell(
                        e.target.checked
                          ? [...tell, p.id]
                          : tell.filter((t) => t !== p.id),
                      )
                    }
                  />
                  {p.name}
                </label>
              ))}
            </fieldset>
          )}
          <button type="submit" disabled={busy || !body.trim()}>
            {bi('Save note', 'नोट सेव करें')}
          </button>
        </form>
      )}
      {msg && (
        <p className="erpWarn" role="alert">
          {msg}
        </p>
      )}
    </section>
  );
}
