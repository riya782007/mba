'use client';

import { stopsOffers } from '@mba/contracts';
import { useEffect, useRef, useState } from 'react';

import { shopReply } from '../lib/shop-reply';

// WhatsApp chats: customers' messages to the shop's WhatsApp number, and the
// shop's answers. Meta lets a shop answer in its own words for 24 hours after
// the customer's last message; after that only an approved template (such as
// the bill message) can start the chat again.

type Bi = (en: string, hi: string) => string;
type Call = (body: Record<string, unknown>) => Promise<unknown>;
type Chat = {
  id: string;
  waId: string;
  name: string | null;
  lastAt: string;
  unread: number;
  openUntil: string | null;
  preview: string | null;
};
type Message = {
  id: string;
  direction: 'in' | 'out';
  kind: string;
  body: string | null;
  status: string;
  sentAt: string;
};

const codeOf = (e: unknown) =>
  e && typeof e === 'object' && 'code' in e ? String(e.code) : '';
const when = (iso: string) =>
  new Date(iso).toLocaleString(undefined, {
    day: 'numeric',
    month: 'short',
    hour: 'numeric',
    minute: '2-digit',
  });
const phone = (waId: string) =>
  waId.startsWith('91') && waId.length === 12
    ? '+91 ' + waId.slice(2, 7) + ' ' + waId.slice(7)
    : '+' + waId;

export function ChatsTab({ bi, call }: { bi: Bi; call: Call }) {
  const [q, search] = useState(''),
    [unread, onlyUnread] = useState(false);
  const [chats, setChats] = useState<Chat[] | null>(null),
    [open, setOpen] = useState<string>(''),
    [messages, setMessages] = useState<Message[]>([]),
    [drafts, setDrafts] = useState<Record<string, string>>({}),
    latestRequest = useRef(0),
    [note, say] = useState(''),
    [busy, wait] = useState(false),
    end = useRef<HTMLDivElement>(null);

  // Discard drafts on leaving this shop. A late response from a different
  // conversation must never populate the selected customer's thread.
  const text = drafts[open] ?? '';
  const setText = (value: string) =>
    setDrafts((previous) => ({ ...previous, [open]: value }));
  const selectChat = (id: string) => {
    if (busy || id === open) return;
    latestRequest.current += 1;
    setMessages([]);
    say('');
    setOpen(id);
  };

  const PROBLEM: Record<string, string> = {
    WINDOW_CLOSED: bi(
      'More than 24 hours have passed since this customer wrote. WhatsApp only lets you reply once they message again, or with an approved template like the bill message.',
      'ग्राहक के आख़िरी मैसेज को 24 घंटे से ज़्यादा हो गए। अब WhatsApp पर जवाब तभी जा सकता है जब वे फिर लिखें, या बिल जैसे मंज़ूर टेम्पलेट से।',
    ),
    WHATSAPP_NOT_CONNECTED: bi(
      'Connect WhatsApp first, on Setup › Stores & warehouses › Connections.',
      'पहले WhatsApp जोड़ें: सेटअप › स्टोर और गोदाम › कनेक्शन।',
    ),
    KEYS_REFUSED: bi(
      'WhatsApp refused the saved connection. Connect WhatsApp again.',
      'WhatsApp ने सहेजा कनेक्शन नहीं माना। WhatsApp फिर से जोड़ें।',
    ),
    PAYMENT_METHOD_NEEDED: bi(
      'Meta needs funds or a payment method on your WhatsApp account before it sends.',
      'भेजने से पहले Meta को आपके WhatsApp खाते में पैसे या भुगतान तरीका चाहिए।',
    ),
    UNREACHABLE: bi(
      'Could not reach WhatsApp just now. Try again in a moment.',
      'अभी WhatsApp तक नहीं पहुँच सके। थोड़ी देर में फिर कोशिश करें।',
    ),
  };

  const loadChats = async () => {
    try {
      setChats(((await call({ action: 'chats' })) as { chats: Chat[] }).chats);
    } catch {
      say(bi('Could not load chats', 'चैट नहीं खुलीं'));
    }
  };
  const loadMessages = async (chat: string) => {
    const request = ++latestRequest.current;
    try {
      const result = (await call({ action: 'chatMessages', chat })) as {
        messages: Message[];
      };
      if (latestRequest.current === request) setMessages(result.messages);
    } catch {
      if (latestRequest.current === request)
        say(bi('Could not load messages', 'मैसेज नहीं खुले'));
    }
  };

  useEffect(() => {
    void loadChats();
    // New messages arrive through Meta's webhook; check every 20 seconds.
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void loadChats();
    }, 20000);
    return () => clearInterval(t);
  }, []);
  useEffect(() => {
    if (!open) return;
    void loadMessages(open);
    void call({ action: 'chatSeen', chat: open }).catch(() => undefined);
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void loadMessages(open);
    }, 10000);
    return () => clearInterval(t);
  }, [open]);
  useEffect(() => {
    end.current?.scrollIntoView({ block: 'nearest' });
  }, [messages.length]);

  const chat = chats?.find((c) => c.id === open);
  const visible = chats?.filter(
    (c) =>
      (!unread || c.unread > 0) &&
      [c.name, c.waId, c.preview]
        .join(' ')
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const last = messages.at(-1);
  const incoming =
    last?.direction === 'in' && (last.kind === 'text' || last.kind === 'button')
      ? (last.body ?? '')
      : '';
  const draft = shopReply(incoming);
  const send = async () => {
    if (busy || !chat || !text.trim()) return;
    wait(true);
    say('');
    try {
      await call({ action: 'chatReply', chat: chat.id, text: text.trim() });
      setText('');
      await loadMessages(chat.id);
      await loadChats();
    } catch (e) {
      say(
        PROBLEM[codeOf(e)] ??
          bi('Not sent. Try again.', 'नहीं गया। फिर कोशिश करें।'),
      );
    } finally {
      wait(false);
    }
  };

  return (
    <section className="nejCard erpChats">
      <h3>{bi('WhatsApp chats', 'WhatsApp चैट')}</h3>
      {chats && !chats.length && (
        <p>
          {bi(
            'No messages yet. When customers reply to your bills or write to your shop’s WhatsApp number, their messages show here.',
            'अभी कोई मैसेज नहीं। जब ग्राहक आपके बिल का जवाब दें या दुकान के WhatsApp नंबर पर लिखें, उनके मैसेज यहाँ दिखेंगे।',
          )}
        </p>
      )}
      {!!chats?.length && (
        <div className="erpFilters">
          <input
            type="search"
            value={q}
            onChange={(e) => search(e.target.value)}
            aria-label={bi('Search conversations', 'चैट खोजें')}
            placeholder={bi(
              'Name, phone or last message',
              'नाम, फोन या आखिरी मैसेज',
            )}
          />
          <button
            type="button"
            aria-pressed={unread}
            onClick={() => onlyUnread(!unread)}
          >
            {bi('Unread', 'अनपढ़े')} · {chats.filter((c) => c.unread > 0).length}
          </button>
        </div>
      )}
      <div className="erpChatsGrid">
        {!!chats?.length && (
          <ul className="erpChatList" aria-label={bi('Chats', 'चैट')}>
            {!visible?.length && (
              <li>{bi('No matching chats', 'कोई चैट नहीं मिली')}</li>
            )}
            {visible?.map((c) => (
              <li key={c.id}>
                <button
                  type="button"
                  aria-pressed={c.id === open}
                  disabled={busy}
                  onClick={() => selectChat(c.id)}
                >
                  <b>{c.name || phone(c.waId)}</b>
                  {c.unread > 0 && (
                    <span
                      className="erpBadge"
                      aria-label={bi(`${c.unread} new`, `${c.unread} नए`)}
                    >
                      {c.unread}
                    </span>
                  )}
                  <small>
                    {when(c.lastAt)}
                    {c.preview && ` · ${c.preview}`}
                  </small>
                </button>
              </li>
            ))}
          </ul>
        )}
        {chat && (
          <div
            className="erpChatThread"
            aria-label={chat.name || phone(chat.waId)}
          >
            <p>
              <b>{chat.name || phone(chat.waId)}</b>{' '}
              <small>{phone(chat.waId)}</small>
            </p>
            <div className="erpChatMessages">
              {messages.map((m) => (
                <p
                  key={m.id}
                  className={m.direction === 'in' ? 'erpChatIn' : 'erpChatOut'}
                >
                  {m.body ?? bi(`(${m.kind})`, `(${m.kind})`)}
                  <br />
                  <small>
                    {when(m.sentAt)}
                    {m.direction === 'out' &&
                      ` · ${
                        m.status === 'read'
                          ? bi('Read', 'पढ़ा')
                          : m.status === 'delivered'
                            ? bi('Delivered', 'पहुँचा')
                            : m.status === 'failed'
                              ? bi('Not delivered', 'नहीं पहुँचा')
                              : bi('Sent', 'भेजा')
                      }`}
                  </small>
                </p>
              ))}
              <div ref={end} />
            </div>
            {stopsOffers(incoming) && (
              <p role="status">
                {bi(
                  'Opt-out request. Do not send offers.',
                  'ऑफ़र रोकने का अनुरोध। ऑफ़र न भेजें।',
                )}
              </p>
            )}
            {chat.openUntil && Date.parse(chat.openUntil) > Date.now() ? (
              <>
                {draft && !text && (
                  <div className="erpFilters chatDraft">
                    <small>
                      {bi(draft.en, draft.hi)} ·{' '}
                      {bi('Draft reply', 'जवाब का मसौदा')}
                    </small>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setText(draft.english)}
                    >
                      English
                    </button>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => setText(draft.hindi)}
                    >
                      हिंदी
                    </button>
                  </div>
                )}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <label>
                    {bi('Reply', 'जवाब')}
                    <textarea
                      disabled={busy}
                      value={text}
                      maxLength={4096}
                      rows={2}
                      onChange={(e) => setText(e.target.value)}
                    />
                  </label>
                  <small>
                    {bi(
                      `You can reply in your own words until ${when(chat.openUntil)}.`,
                      `${when(chat.openUntil)} तक अपने शब्दों में जवाब दे सकते हैं।`,
                    )}
                  </small>
                  <button className="primary" disabled={busy || !text.trim()}>
                    {bi('Send', 'भेजें')}
                  </button>
                </form>
              </>
            ) : (
              <p>{PROBLEM.WINDOW_CLOSED}</p>
            )}
          </div>
        )}
      </div>
      {note && <p role="status">{note}</p>}
    </section>
  );
}
