import { useLocale } from 'next-intl';
import { useRef, useState } from 'react';

import { compress } from './model';

const entire = { left: 0, top: 0, right: 0, bottom: 0 };
export function BillCrop({
  file,
  original,
  apply,
}: {
  file: File;
  original: string;
  apply: (src: string) => void;
}) {
  const hi = useLocale() === 'hi',
    dialog = useRef<HTMLDialogElement>(null);
  const [edges, set] = useState(entire),
    [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const labels = hi
    ? { left: 'बाएँ', right: 'दाएँ', top: 'ऊपर', bottom: 'नीचे' }
    : { left: 'Left', right: 'Right', top: 'Top', bottom: 'Bottom' };
  const title = hi ? 'फ़ोटो काटें' : 'Crop photo';
  return (
    <>
      <button type="button" onClick={() => dialog.current?.showModal()}>
        {title}
      </button>
      <dialog
        className="photo-viewer crop-bill"
        aria-label={title}
        ref={dialog}
        onCancel={(e) => {
          if (busy) e.preventDefault();
        }}
      >
        <h3>{title}</h3>
        <p>
          {hi
            ? 'सिर्फ़ बाहर का हिस्सा हटाएँ। सप्लायर, सभी पंक्तियाँ और जोड़ रखें।'
            : 'Trim the background. Keep the supplier, every row and the totals inside the frame.'}
        </p>
        <div className="crop-frame">
          <img src={original} alt={hi ? 'मूल फ़ोटो' : 'Original bill'} />
          <div
            style={{
              left: edges.left + '%',
              right: edges.right + '%',
              top: edges.top + '%',
              bottom: edges.bottom + '%',
            }}
          />
        </div>
        <div className="crop-sliders">
          {(['left', 'right', 'top', 'bottom'] as const).map((key) => (
            <label key={key}>
              {labels[key]} · {edges[key]}%
              <input
                aria-label={labels[key]}
                type="range"
                min={0}
                max={45}
                value={edges[key]}
                disabled={busy}
                onChange={(e) =>
                  set({ ...edges, [key]: Number(e.target.value) })
                }
              />
            </label>
          ))}
        </div>
        {error && (
          <p role="alert">
            {hi
              ? 'फ़ोटो नहीं काटी गई।'
              : 'Could not crop. The original is unchanged.'}
          </p>
        )}
        <div className="flexLine">
          <button type="button" disabled={busy} onClick={() => set(entire)}>
            {hi ? 'रीसेट' : 'Reset'}
          </button>
          <button
            type="button"
            disabled={busy}
            onClick={() => dialog.current?.close()}
          >
            {hi ? 'रद्द करें' : 'Cancel'}
          </button>
          <button
            type="button"
            disabled={busy}
            className="strong"
            onClick={async () => {
              wait(true);
              fail(false);
              try {
                apply(await compress(file, edges));
                dialog.current?.close();
              } catch {
                fail(true);
              } finally {
                wait(false);
              }
            }}
          >
            {hi ? 'फ़ोटो लगाएँ' : 'Use photo'}
          </button>
        </div>
      </dialog>
    </>
  );
}
