import { useEffect, useRef, useState } from 'react';

type LocalRecognizer = {
  processLocally: boolean;
  lang: string;
  onresult: (e: {
    results: ArrayLike<ArrayLike<{ transcript: string }>>;
  }) => void;
  onerror: () => void;
  onend: () => void;
  start(): void;
  abort(): void;
};
type LocalAPI = {
  new (): LocalRecognizer;
  available?: (request: {
    langs: string[];
    processLocally: true;
  }) => Promise<string>;
};

// Never fall back to a browser's default remote speech service. A transcript
// only populates the query. A cashier still has to pick the variant and rack.
export function VoiceSearch({
  hi,
  onQuery,
  notice,
}: {
  hi: boolean;
  onQuery: (value: string) => void;
  notice: (s: string) => void;
}) {
  const [listening, set] = useState(false);
  const active = useRef<LocalRecognizer | null>(null);
  useEffect(
    () => () => {
      const prev = active.current;
      active.current = null;
      prev?.abort();
    },
    [],
  );
  const label = hi ? 'बोलकर खोजें' : 'Voice search';
  const fallback = hi
    ? 'इस डिवाइस पर स्थानीय वॉइस उपलब्ध नहीं है। टाइप करें या स्कैन करें।'
    : 'On-device speech is unavailable. Type or scan instead.';
  async function start() {
    if (active.current) {
      const prev = active.current;
      active.current = null;
      prev.abort();
      set(false);
      notice('');
      return;
    }
    const api = (window as Window & { SpeechRecognition?: LocalAPI })
      .SpeechRecognition;
    if (!api?.available) {
      notice(fallback);
      return;
    }
    try {
      const r = new api();
      if (!('processLocally' in r)) {
        notice(fallback);
        return;
      }
      r.processLocally = true;
      r.lang = hi ? 'hi-IN' : 'en-IN';
      active.current = r;
      set(true);
      const availability = await api.available({
        langs: [r.lang],
        processLocally: true,
      });
      if (active.current !== r) return;
      if (availability !== 'available' || r.processLocally !== true) {
        active.current = null;
        set(false);
        notice(fallback);
        return;
      }
      notice(hi ? 'सामान का नाम बोलें' : 'Say an item name');
      let received = false;
      r.onresult = (e) => {
        if (active.current !== r) return;
        const text = e.results[0]?.[0]?.transcript.trim().slice(0, 100);
        if (text) {
          received = true;
          onQuery(text);
          notice(hi ? 'सही आइटम चुनें।' : 'Choose the correct item.');
        }
      };
      r.onend = () => {
        if (active.current === r) {
          active.current = null;
          set(false);
          if (!received)
            notice(
              hi
                ? 'आवाज़ स्पष्ट नहीं थी। फिर प्रयास करें।'
                : 'No item heard. Try again or type.',
            );
        }
      };
      r.onerror = () => {
        if (active.current === r) {
          active.current = null;
          set(false);
          notice(fallback);
        }
      };
      r.start();
    } catch {
      active.current = null;
      set(false);
      notice(fallback);
    }
  }
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      aria-pressed={listening}
      onClick={() => void start()}
    >
      <svg
        aria-hidden="true"
        viewBox="0 0 24 24"
        width="20"
        height="20"
        stroke="currentColor"
        fill="none"
        strokeWidth="2"
        strokeLinecap="round"
      >
        {listening ? (
          <rect width="12" height="12" x="6" y="6" fill="currentColor" />
        ) : (
          <>
            <rect x="9" y="2" width="6" height="13" rx="3" />
            <path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M8 22h8" />
          </>
        )}
      </svg>
    </button>
  );
}
