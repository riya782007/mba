import { useEffect, useState } from 'react';

type Detector = new () => {
  detect: (
    image: HTMLImageElement,
  ) => Promise<{ format: string; rawValue: string }[]>;
};
type Format = 'code128' | 'ean13' | 'qr';

// Shop artwork stays on this device. A photograph has no reliable physical scale.
export function StickerReference({
  hi,
  useFormat,
}: {
  hi: boolean;
  useFormat: (key: Format) => void;
}) {
  const [file, choose] = useState<File>(),
    [preview, show] = useState(''),
    [match, found] = useState<Format>(),
    [error, fail] = useState(false);
  const t = (en: string, h: string) => (hi ? h : en);
  useEffect(() => {
    if (!file) return;
    const src = URL.createObjectURL(file);
    show(src);
    return () => URL.revokeObjectURL(src);
  }, [file]);
  return (
    <details className="reference">
      <summary>{t('Match an existing sticker', 'पुराने स्टिकर से मिलाएँ')}</summary>
      <p>
        {t(
          'Choose a clear, straight photo with all edges visible. It stays on this device. Measure width, height and gaps in mm before choosing a preset.',
          'पूरे किनारों सहित सीधी फ़ोटो चुनें। यह इसी डिवाइस पर रहती है। प्रीसेट से पहले चौड़ाई, ऊँचाई और गैप मिमी में मापें।',
        )}
      </p>
      <input
        type="file"
        aria-label={t('Sticker photo', 'स्टिकर की फ़ोटो')}
        accept="image/jpeg,image/png,image/webp"
        onChange={(e) => {
          const next = e.target.files?.[0];
          e.target.value = '';
          if (!next) return;
          found(undefined);
          show('');
          choose(undefined);
          const invalid =
            !['image/jpeg', 'image/png', 'image/webp'].includes(next.type) ||
            next.size > 10000000;
          fail(invalid);
          if (!invalid) choose(next);
        }}
      />
      {error && (
        <p role="alert">
          {t(
            'Choose a JPG, PNG or WebP under 10 MB.',
            '10 MB से छोटी JPG, PNG या WebP चुनें।',
          )}
        </p>
      )}
      {preview && (
        <>
          <img
            key={preview}
            src={preview}
            alt={t('Existing sticker', 'पुराना स्टिकर')}
            onError={() => {
              fail(true);
              show('');
              choose(undefined);
            }}
            onLoad={(e) => {
              const DetectorApi = (
                window as Window & { BarcodeDetector?: Detector }
              ).BarcodeDetector;
              if (!DetectorApi) return;
              const image = e.currentTarget;
              void Promise.resolve()
                .then(() => new DetectorApi().detect(image))
                .then((results) => {
                  if (!image.isConnected || results.length !== 1) return;
                  const format = results[0]?.format;
                  found(
                    format === 'code_128'
                      ? 'code128'
                      : format === 'ean_13'
                        ? 'ean13'
                        : format === 'qr_code'
                          ? 'qr'
                          : undefined,
                  );
                })
                .catch(() => {
                  /* The image still works as a visual reference. */
                });
            }}
          />
          {match ? (
            <button type="button" onClick={() => useFormat(match)}>
              {t('Use detected type', 'पहचाना प्रकार लगाएँ')} ·{' '}
              {match.toUpperCase()}
            </button>
          ) : (
            <p>
              {t(
                'Compare the photo with the preview. Choose the code type manually if detection is unavailable.',
                'फ़ोटो को प्रिव्यू से मिलाएँ। कोड न पहचाने तो प्रकार ख़ुद चुनें।',
              )}
            </p>
          )}
          <button
            type="button"
            onClick={() => {
              choose(undefined);
              show('');
              found(undefined);
            }}
          >
            {t('Remove photo', 'फ़ोटो हटाएँ')}
          </button>
        </>
      )}
    </details>
  );
}
