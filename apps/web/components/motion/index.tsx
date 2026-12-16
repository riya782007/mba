'use client';

import './motion.css';

import {
  type CSSProperties,
  type ReactNode,
  useEffect,
  useRef,
  useState,
} from 'react';

function prefersReducedMotion(): boolean {
  if (typeof window === 'undefined' || !window.matchMedia) return false;
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

export function VelocityMarquee({
  items,
  restSpeed = 22,
  direction = -1,
  ariaLabel,
  className = '',
}: {
  items: readonly ReactNode[];
  restSpeed?: number;
  direction?: 1 | -1;
  ariaLabel: string;
  className?: string;
}) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const railRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const [reduced, setReduced] = useState(false);
  const pausedRef = useRef(false);
  const visibleRef = useRef(true);

  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const update = () => setReduced(Boolean(mq?.matches));
    update();
    mq?.addEventListener('change', update);
    return () => mq?.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    const wrap = wrapRef.current;
    const rail = railRef.current;
    const track = trackRef.current;
    if (!wrap || !rail || !track || reduced) return;

    let offset = 0;
    let dir: 1 | -1 = direction;
    let boost = 0;
    let lastTime = performance.now();
    let lastScrollY = window.scrollY;
    let lastScrollTime = performance.now();
    let rafId = 0;
    let active = true;

    const io = new IntersectionObserver(
      (entries) => {
        visibleRef.current = entries.some((e) => e.isIntersecting);
      },
      { rootMargin: '120px 0px' },
    );
    io.observe(wrap);

    const onScroll = () => {
      const now = performance.now();
      const dt = Math.max(8, now - lastScrollTime);
      const dy = window.scrollY - lastScrollY;
      lastScrollY = window.scrollY;
      lastScrollTime = now;
      if (Math.abs(dy) < 0.5) return;
      const scrollPxPerSec = (Math.abs(dy) / dt) * 1000;
      const added = Math.min(240, scrollPxPerSec * 0.35);
      dir = dy > 0 ? direction : ((direction * -1) as 1 | -1);
      boost = Math.max(boost, added);
    };

    window.addEventListener('scroll', onScroll, { passive: true });

    const tick = (now: number) => {
      if (!active) return;
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      if (visibleRef.current && !pausedRef.current) {
        const width = track.offsetWidth;
        if (width > 0) {
          const speed = Math.min(240, restSpeed + boost);
          offset += dir * speed * dt;
          if (offset <= -width) offset += width;
          if (offset > 0) offset -= width;
          rail.style.transform = `translate3d(${offset.toFixed(2)}px, 0, 0)`;
        }
      }

      // Exponential spring-like settle back to rest in ~450 ms
      if (boost > 0.2) {
        boost *= Math.exp(-dt / 0.14);
        if (boost < 0.2) boost = 0;
      }

      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);

    return () => {
      active = false;
      cancelAnimationFrame(rafId);
      io.disconnect();
      window.removeEventListener('scroll', onScroll);
    };
  }, [direction, reduced, restSpeed]);

  return (
    <div
      ref={wrapRef}
      role="region"
      aria-label={ariaLabel}
      className={`vm-wrap ${reduced ? 'vm-reduced' : ''} ${className}`.trim()}
      onMouseEnter={() => {
        pausedRef.current = true;
      }}
      onMouseLeave={() => {
        pausedRef.current = false;
      }}
      onFocusCapture={() => {
        pausedRef.current = true;
      }}
      onBlurCapture={() => {
        pausedRef.current = false;
      }}
    >
      <div ref={railRef} className="vm-rail">
        <div ref={trackRef} className="vm-track">
          {items.map((item, idx) => (
            <div key={`a-${idx}`}>{item}</div>
          ))}
        </div>
        {!reduced && (
          <div className="vm-track" aria-hidden="true">
            {items.map((item, idx) => (
              <div key={`b-${idx}`}>{item}</div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

const DIGITS = ['0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];

export function OdometerNumber({
  value,
  label,
  delayMs = 0,
  className = '',
}: {
  value: string;
  label?: string;
  delayMs?: number;
  className?: string;
}) {
  const ref = useRef<HTMLSpanElement>(null);
  const [entered, setEntered] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setEntered(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setEntered(true);
          io.disconnect();
        }
      },
      { threshold: 0.4 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const chars = Array.from(value);
  const style = { '--odo-delay': `${delayMs}ms` } as CSSProperties;

  return (
    <span ref={ref} className={`odo-root ${className}`.trim()}>
      <span className="srOnly">{label ? `${value} ${label}` : value}</span>
      <span className="odo-track-wrap" aria-hidden="true">
        {chars.map((ch, idx) => {
          const rKey = chars.length - idx;
          const digit = ch >= '0' && ch <= '9' ? Number(ch) : -1;
          if (digit < 0) {
            return (
              <span key={`${rKey}-${ch}`} className="odo-static">
                {ch}
              </span>
            );
          }
          const shift = entered ? -digit * 10 : 0;
          return (
            <span key={`${rKey}-d`} className="odo-col">
              <span
                className="odo-reel"
                style={{
                  ...style,
                  transform: `translateY(${shift}%)`,
                }}
              >
                {DIGITS.map((d) => (
                  <span key={d} className="odo-digit">
                    {d}
                  </span>
                ))}
              </span>
            </span>
          );
        })}
      </span>
    </span>
  );
}

export function Reveal({
  children,
  className = '',
  delayMs = 0,
  as = 'div',
}: {
  children: ReactNode;
  className?: string;
  delayMs?: number;
  as?: 'div' | 'section';
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    if (prefersReducedMotion()) {
      setVisible(true);
      return;
    }
    const el = ref.current;
    if (!el) return;
    const io = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setVisible(true);
          io.disconnect();
        }
      },
      { rootMargin: '0px 0px -8% 0px', threshold: 0.08 },
    );
    io.observe(el);
    return () => io.disconnect();
  }, []);

  const Tag = as;
  return (
    <Tag
      ref={ref as never}
      className={`reveal-block ${visible ? 'is-visible' : ''} ${className}`.trim()}
      style={{ '--reveal-delay': `${delayMs}ms` } as CSSProperties}
    >
      {children}
    </Tag>
  );
}

export function RotatingWord({
  words,
  intervalMs = 2600,
  className = '',
}: {
  words: readonly string[];
  intervalMs?: number;
  className?: string;
}) {
  const [index, setIndex] = useState(0);
  const [leaving, setLeaving] = useState(false);

  useEffect(() => {
    if (words.length <= 1 || prefersReducedMotion()) return;
    let swapTimer: ReturnType<typeof setTimeout> | undefined;
    const id = setInterval(() => {
      setLeaving(true);
      swapTimer = setTimeout(() => {
        setIndex((prev) => (prev + 1) % words.length);
        setLeaving(false);
      }, 240);
    }, intervalMs);
    return () => {
      clearInterval(id);
      if (swapTimer) clearTimeout(swapTimer);
    };
  }, [intervalMs, words]);

  return (
    <span className={`rot-word-wrap ${className}`.trim()} aria-live="polite">
      <span className={`rot-word ${leaving ? 'is-out' : ''}`}>
        {words[index] ?? ''}
      </span>
    </span>
  );
}

export function RollLabel({ text }: { text: string }) {
  return (
    <span className="roll-label">
      <span className="roll-primary">{text}</span>
      <span className="roll-copy" aria-hidden="true">
        {text}
      </span>
    </span>
  );
}

export function ArrowSwap() {
  return (
    <span className="arrow-swap" aria-hidden="true">
      <span>↗</span>
      <span>↗</span>
    </span>
  );
}
