import { useEffect, useRef } from 'react';

export interface HidBufferOptions {
  /** Max gap between keystrokes to classify input as scanner burst (ms). Default 65 ms. */
  readonly maxIntervalMs?: number;
  /** Minimum character count for a valid barcode burst. Default 3 chars. */
  readonly minLength?: number;
}

/**
 * Distinguishes sub-65 ms hardware HID barcode-wedge bursts from human keyboard typing
 * and queues completed scans in strict FIFO order.
 */
export class HidScanBuffer {
  private buf = '';
  private lastTs = 0;
  private burstPairs = 0;
  private readonly maxIntervalMs: number;
  private readonly minLength: number;

  constructor(options: HidBufferOptions = {}) {
    this.maxIntervalMs = options.maxIntervalMs ?? 65;
    this.minLength = options.minLength ?? 3;
  }

  feed(
    key: string,
    timestampMs: number,
  ): { readonly scan: string | null; readonly fromBurst: boolean } {
    if (key === 'Enter' || key === 'Tab') {
      const value = this.buf.trim();
      const fromBurst = this.burstPairs >= Math.max(1, this.minLength - 1);
      this.reset();
      if (value.length >= this.minLength && fromBurst) {
        return { scan: value, fromBurst: true };
      }
      return { scan: null, fromBurst: false };
    }

    if (key.length !== 1) {
      return { scan: null, fromBurst: false };
    }

    const delta = this.lastTs > 0 ? timestampMs - this.lastTs : 0;
    if (this.lastTs > 0 && delta <= this.maxIntervalMs) {
      this.burstPairs += 1;
    } else if (this.lastTs > 0 && delta > this.maxIntervalMs * 3) {
      this.buf = '';
      this.burstPairs = 0;
    }

    this.lastTs = timestampMs;
    this.buf += key;
    return { scan: null, fromBurst: false };
  }

  reset(): void {
    this.buf = '';
    this.lastTs = 0;
    this.burstPairs = 0;
  }
}

/**
 * Global capture-phase USB/Bluetooth HID scanner hook + FIFO dispatch queue.
 * Captures rush-hour scans anywhere on the billing view without hijacking normal form typing.
 */
export function useHidWedge(
  onScan: (code: string) => void,
  active = true,
): void {
  const cbRef = useRef(onScan);
  cbRef.current = onScan;

  useEffect(() => {
    if (!active || typeof window === 'undefined') return;
    const buffer = new HidScanBuffer({ maxIntervalMs: 65, minLength: 3 });
    const queue: string[] = [];
    let draining = false;

    const drain = () => {
      if (draining) return;
      draining = true;
      try {
        while (queue.length) {
          const next = queue.shift();
          if (next) cbRef.current(next);
        }
      } finally {
        draining = false;
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      const target = e.target as HTMLElement | null;
      // A fast PIN or passphrase must never enter the barcode buffer.
      if (target instanceof HTMLInputElement && target.type === 'password') {
        buffer.reset();
        return;
      }
      const tag = target?.tagName ?? '';
      const isScanBox = target?.id === 'scan';
      // When typing in an unrelated input box, still monitor rapid burst speed; only intercept if burst triggered
      const inOtherInput =
        !isScanBox &&
        (tag === 'INPUT' || tag === 'TEXTAREA' || target?.isContentEditable);

      const res = buffer.feed(e.key, e.timeStamp || Date.now());
      if (res.scan) {
        if (isScanBox) {
          // Let the #scan box's own Enter or handle uniformly; prevent duplicate firing
          e.preventDefault();
          e.stopPropagation();
        } else if (inOtherInput || res.fromBurst) {
          e.preventDefault();
          e.stopPropagation();
        }
        queue.push(res.scan);
        drain();
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      buffer.reset();
    };
  }, [active]);
}
