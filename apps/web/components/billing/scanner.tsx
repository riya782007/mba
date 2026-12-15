import jsQR from 'jsqr';
import { useTranslations } from 'next-intl';
import { useEffect, useRef, useState } from 'react';

type DetectorCtor = new (opts?: { formats?: string[] }) => {
  detect: (video: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};

const BARCODE_FORMATS = [
  'qr_code',
  'code_128',
  'ean_13',
  'ean_8',
  'code_39',
  'upc_a',
  'upc_e',
];

/**
 * Cross-browser POS Camera Scanner:
 * 1. Uses hardware-accelerated BarcodeDetector (1D + 2D formats) when available (Chrome/Edge/Android).
 * 2. Falls back cleanly to canvas frame capture + jsQR decoder on Safari / iOS / Firefox.
 */
export function Camera({ done }: { done: (code: string) => void }) {
  const t = useTranslations('pos'),
    [error, fail] = useState(false),
    [torchOn, setTorchOn] = useState(false),
    [hasTorch, setHasTorch] = useState(false),
    video = useRef<HTMLVideoElement>(null),
    trackRef = useRef<MediaStreamTrack | null>(null);

  const toggleTorch = async () => {
    const track = trackRef.current;
    if (!track) return;
    const next = !torchOn;
    try {
      await track.applyConstraints({
        advanced: [{ torch: next } as MediaTrackConstraintSet],
      });
      setTorchOn(next);
    } catch {
      /* torch unavailable */
    }
  };

  useEffect(() => {
    let stopped = false,
      stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());

    async function read() {
      const el = video.current;
      if (!el || !navigator.mediaDevices?.getUserMedia) throw new Error();

      stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'environment',
          width: { ideal: 1280 },
          height: { ideal: 720 },
        },
      });
      if (stopped) {
        stop();
        return;
      }

      const vTrack = stream.getVideoTracks()[0] ?? null;
      trackRef.current = vTrack;
      if (vTrack && typeof vTrack.getCapabilities === 'function') {
        const caps = vTrack.getCapabilities() as MediaTrackCapabilities & {
          torch?: boolean;
        };
        if (caps.torch) setHasTorch(true);
      }

      el.srcObject = stream;
      await el.play();

      const Reader = (window as Window & { BarcodeDetector?: DetectorCtor })
        .BarcodeDetector;

      let detector: InstanceType<DetectorCtor> | null = null;
      if (Reader) {
        try {
          detector = new Reader({ formats: BARCODE_FORMATS });
        } catch {
          detector = new Reader();
        }
      }

      const canvas = detector ? null : document.createElement('canvas');
      const ctx = canvas
        ? canvas.getContext('2d', { willReadFrequently: true })
        : null;

      while (!stopped) {
        if (detector) {
          const result = await detector.detect(el).catch(() => []);
          if (result[0]?.rawValue && !stopped) {
            done(result[0].rawValue);
            return;
          }
        } else if (canvas && ctx && el.videoWidth > 0 && el.videoHeight > 0) {
          canvas.width = el.videoWidth;
          canvas.height = el.videoHeight;
          ctx.drawImage(el, 0, 0, canvas.width, canvas.height);
          const frame = ctx.getImageData(0, 0, canvas.width, canvas.height);
          const decoded = jsQR(frame.data, frame.width, frame.height, {
            inversionAttempts: 'dontInvert',
          });
          if (decoded?.data && !stopped) {
            done(decoded.data);
            return;
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 110));
      }
    }

    void read().catch(() => {
      stop();
      if (!stopped) fail(true);
    });

    return () => {
      stopped = true;
      trackRef.current = null;
      stop();
    };
  }, [done]);

  return (
    <div className="fields" style={{ flexDirection: 'column', gap: '8px' }}>
      {error ? (
        <p role="alert">{t('noCamera')}</p>
      ) : (
        <video
          ref={video}
          muted
          playsInline
          style={{ maxWidth: '100%', borderRadius: '8px' }}
        />
      )}
      <div className="fields">
        {hasTorch && !error && (
          <button type="button" onClick={() => void toggleTorch()}>
            {torchOn ? 'Flash Off' : 'Flashlight'}
          </button>
        )}
        <button type="button" onClick={() => done('')}>
          {t('stop')}
        </button>
      </div>
    </div>
  );
}
