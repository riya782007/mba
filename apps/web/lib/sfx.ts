export type SfxKind = 'tap' | 'scan' | 'success' | 'warn';

const STORAGE_KEY = 'nej-sfx';

let sharedCtx: AudioContext | undefined;

export function isSfxEnabled(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export function setSfxEnabled(on: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(STORAGE_KEY, on ? 'on' : 'off');
  } catch {
    /* ignore storage restrictions */
  }
}

function tone(
  ctx: AudioContext,
  freq: number,
  duration: number,
  delay = 0,
  gainPeak = 0.045,
  type: OscillatorType = 'sine',
): void {
  const start = ctx.currentTime + delay;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, start);
  gain.gain.setValueAtTime(0.0001, start);
  gain.gain.exponentialRampToValueAtTime(gainPeak, start + 0.012);
  gain.gain.exponentialRampToValueAtTime(0.0001, start + duration);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(start);
  osc.stop(start + duration + 0.02);
}

/** Play subtle synthesized feedback using Web Audio API (no external assets). */
export function playSfx(kind: SfxKind): void {
  if (typeof window === 'undefined' || !isSfxEnabled()) return;
  try {
    const AudioCtor =
      window.AudioContext ||
      (window as Window & { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!AudioCtor) return;
    sharedCtx ??= new AudioCtor();
    if (sharedCtx.state === 'suspended') {
      void sharedCtx.resume().catch(() => {});
    }
    if (kind === 'tap') {
      tone(sharedCtx, 580, 0.055, 0, 0.025, 'triangle');
    } else if (kind === 'scan') {
      tone(sharedCtx, 1320, 0.075, 0, 0.04, 'sine');
    } else if (kind === 'success') {
      tone(sharedCtx, 587.33, 0.11, 0, 0.04, 'triangle');
      tone(sharedCtx, 880, 0.16, 0.075, 0.045, 'triangle');
    } else {
      tone(sharedCtx, 310, 0.14, 0, 0.045, 'sawtooth');
    }
  } catch {
    /* Audio playback is strictly optional feedback */
  }
}
