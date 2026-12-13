import { useEffect, useRef, useState } from 'react';
import { useTranslations } from 'next-intl';
type Detector = new () => {
  detect: (video: HTMLVideoElement) => Promise<{ rawValue: string }[]>;
};
export function Camera({ done }: { done: (code: string) => void }) {
  const t = useTranslations('pos'),
    [error, fail] = useState(false),
    video = useRef<HTMLVideoElement>(null);
  useEffect(() => {
    let stopped = false,
      stream: MediaStream | undefined;
    const stop = () => stream?.getTracks().forEach((track) => track.stop());
    async function read() {
      const Reader = (window as Window & { BarcodeDetector?: Detector })
        .BarcodeDetector;
      const el = video.current;
      if (!Reader || !el) throw new Error();
      const detector = new Reader();
      stream = await navigator.mediaDevices.getUserMedia({
        video: { facingMode: 'environment' },
      });
      if (stopped) {
        stop();
        return;
      }
      el.srcObject = stream;
      await el.play();
      while (!stopped) {
        const result = await detector.detect(el);
        if (result[0] && !stopped) {
          done(result[0].rawValue);
          return;
        }
        await new Promise((resolve) => setTimeout(resolve, 120));
      }
    }
    void read().catch(() => {
      stop();
      if (!stopped) fail(true);
    });
    return () => {
      stopped = true;
      stop();
    };
  }, [done]);
  return (
    <div>
      {error ? (
        <p role="alert">{t('noCamera')}</p>
      ) : (
        <video ref={video} muted playsInline />
      )}
      <button onClick={() => done('')}>{t('stop')}</button>
    </div>
  );
}
