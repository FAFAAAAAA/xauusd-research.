'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

/* Shared UI building blocks. Every page uses these so the app looks like one product. */

export function Status({ on, error, children }: { on: boolean; error?: boolean; children: React.ReactNode }) {
  return <span className="row" style={{ gap: 8, flexWrap: 'nowrap' }}><span className={`dot ${error ? 'err' : on ? 'on' : ''}`} aria-hidden />{children}</span>;
}
export function ModeTag({ mode, test }: { mode: string; test?: boolean }) {
  return (
    <span className="row" style={{ gap: 6 }}>
      <span className={`tag ${mode === 'LIVE' ? 'live' : 'bt'}`}>{mode === 'LIVE' ? 'Live' : 'Simulasi'}</span>
      {test ? <span className="tag test">Tes</span> : null}
    </span>
  );
}

export function PageHead({ title, sub, eyebrow, actions, children }: { title: string; sub?: string; eyebrow?: string; actions?: React.ReactNode; children?: React.ReactNode }) {
  return (
    <header className="page-head">
      {eyebrow ? <span className="eyebrow">{eyebrow}</span> : null}
      <div className="ph-top"><h1>{title}</h1>{actions ? <div className="ph-actions">{actions}</div> : null}</div>
      {sub ? <p className="sub">{sub}</p> : null}
      {children}
    </header>
  );
}

/** Section header inside a card: title on the left, optional meta / action on the right. */
export function SecHead({ title, meta, children }: { title: React.ReactNode; meta?: React.ReactNode; children?: React.ReactNode }) {
  return <div className="sec-head"><h2>{title}</h2>{children ?? (meta != null ? <span className="meta">{meta}</span> : null)}</div>;
}

/** One number with its label. `tone` colours profit / loss. */
export function Metric({ label, value, tone, hint }: { label: string; value: React.ReactNode; tone?: string; hint?: React.ReactNode }) {
  return (
    <div className="metric">
      <span className="k">{label}</span>
      <span className={`v ${tone ?? ''}`}>{value}</span>
      {hint ? <span className="h">{hint}</span> : null}
    </div>
  );
}
export function Metrics({ cols = 4, children }: { cols?: 2 | 3 | 4; children: React.ReactNode }) {
  return <div className={`metrics m${cols}`}>{children}</div>;
}

const EMPTY_ICON = <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M4 13h4l2 3h4l2-3h4" /><path d="M5.5 6.5 4 13v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5l-1.5-6.5A1 1 0 0 0 17.5 5.7h-11a1 1 0 0 0-1 .8z" /></svg>;
export function EmptyState({ title, children, action }: { title: string; children?: React.ReactNode; action?: React.ReactNode }) {
  return (
    <div className="empty-state">
      <span className="ei">{EMPTY_ICON}</span>
      <h2>{title}</h2>
      {children ? <p>{children}</p> : null}
      {action ? <div style={{ marginTop: 6 }}>{action}</div> : null}
    </div>
  );
}

/** Quiet note (12 Dec 2026, owner: grey paragraphs looked old): small icon, a short dark title, at most one short line under it.
 *  For empty / waiting / failed states inside cards and charts. */
const QUIET_ICON = {
  empty: <path d="M4 13h4l2 3h4l2-3h4M5.5 6.5 4 13v5a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-5l-1.5-6.5A1 1 0 0 0 17.5 5.7h-11a1 1 0 0 0-1 .8z" />,
  wait: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5V12l3 2" /></>,
  error: <><circle cx="12" cy="12" r="8.5" /><path d="M12 7.5v5.5M12 16.2v.3" /></>,
  scan: <><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3" /></>,
} as const;
export function Quiet({ icon = 'empty', title, sub, center }: { icon?: keyof typeof QUIET_ICON; title: string; sub?: React.ReactNode; center?: boolean }) {
  return (
    <div className={`quiet${center ? ' center' : ''}`} role="status">
      <span className="qi" aria-hidden><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round">{QUIET_ICON[icon]}</svg></span>
      <span className="qt"><b>{title}</b>{sub ? <small>{sub}</small> : null}</span>
    </div>
  );
}

/** Loading placeholder shaped like the content it stands in for (no layout jump when data arrives). */
export function Loading({ what = 'data', variant = 'page' }: { what?: string; variant?: 'page' | 'dashboard' | 'list' | 'block' }) {
  return (
    <div className="skeleton" role="status" aria-label={`Memuat ${what}`}>
      {variant === 'dashboard' ? <>
        <span className="sk sk-lg" />
        <div className="sk-row m4"><span className="sk" /><span className="sk" /><span className="sk" /><span className="sk" /></div>
        <span className="sk sk-md" />
      </> : variant === 'list' ? <>
        <span className="sk sk-line" style={{ width: '60%' }} /><span className="sk sk-line" style={{ width: '85%' }} /><span className="sk sk-line" style={{ width: '45%' }} />
      </> : variant === 'block' ? <span className="sk sk-md" /> : <>
        <span className="sk sk-lg" /><span className="sk sk-md" /><span className="sk sk-sm" />
      </>}
    </div>
  );
}
export function ErrorBox({ error, retry }: { error: string; retry?: () => void }) {
  return <div className="error row between" role="alert"><span style={{ minWidth: 0 }}>{error}</span>{retry ? <button className="btn sm" onClick={retry}>Coba lagi</button> : null}</div>;
}
export function Spinner() { return <span className="spin" aria-hidden />; }

/* --------------------------------------------------------------- segmented control with a sliding indicator */
export function Seg<T extends string | number>({ options, value, onChange, label, scroll = false, full = false }: {
  options: ReadonlyArray<readonly [T, React.ReactNode]>; value: T | null; onChange: (v: T) => void; label?: string; scroll?: boolean; full?: boolean;
}) {
  const box = useRef<HTMLDivElement>(null);
  const ind = useRef<HTMLSpanElement>(null);
  const ready = useRef(false);
  const place = useCallback(() => {
    const b = box.current, i = ind.current;
    if (!b || !i) return;
    const el = b.querySelector<HTMLButtonElement>('button[aria-pressed="true"]');
    if (!el) { i.style.opacity = '0'; return; }
    i.dataset.ready = String(ready.current);
    i.style.opacity = '1';
    i.style.width = `${el.offsetWidth}px`;
    i.style.transform = `translateX(${el.offsetLeft}px)`;
    if (scroll) {
      const l = el.offsetLeft, r = l + el.offsetWidth;
      if (l < b.scrollLeft || r > b.scrollLeft + b.clientWidth) b.scrollTo({ left: Math.max(0, l - 24), behavior: ready.current ? 'smooth' : 'auto' });
    }
    ready.current = true;
  }, [scroll]);
  useLayoutEffect(place, [place, value, options.length]);
  useEffect(() => {
    if (typeof ResizeObserver === 'undefined' || !box.current) return;
    const ro = new ResizeObserver(() => { const was = ready.current; ready.current = false; place(); ready.current = was; });
    ro.observe(box.current);
    return () => ro.disconnect();
  }, [place]);
  return (
    <div ref={box} className={`seg has-ind${scroll ? ' scroll' : ''}${full ? ' full' : ''}`} role="group" aria-label={label}>
      <span ref={ind} className="seg-ind" data-ready="false" aria-hidden />
      {options.map(([v, l]) => <button key={String(v)} type="button" aria-pressed={value === v} onClick={() => onChange(v)}>{l}</button>)}
    </div>
  );
}

/* --------------------------------------------------------------- bottom sheet (phone) / modal (desktop)
 * Closing plays the exit (motion.css) and finishes on its animationend; a 260 ms timer finishes it anyway
 * (reduced motion, an interrupted animation, a hidden tab), so a sheet can never get stuck half closed.
 * Phone: drag the handle / header down (or the content when it is scrolled to the top) to close. */
export function Sheet({ title, onClose, children }: { title: React.ReactNode; onClose: () => void; children: React.ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [closing, setClosing] = useState(false);
  const done = useRef(onClose);
  done.current = onClose;
  const state = useRef({ closing: false, finished: false, timer: 0 });
  useEffect(() => {
    const d = ref.current;
    if (d && !d.open) { try { d.showModal(); } catch { d.setAttribute('open', ''); } }
    const prev = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    const st = state.current;
    return () => { document.documentElement.style.overflow = prev; window.clearTimeout(st.timer); };
  }, []);
  const finish = useCallback(() => {
    const st = state.current;
    if (st.finished) return;
    st.finished = true;
    window.clearTimeout(st.timer);
    try { ref.current?.close(); } catch { /* already closed */ }
    done.current();
  }, []);
  const close = useCallback(() => {
    const st = state.current;
    if (st.closing) return;
    st.closing = true;
    setClosing(true);
    st.timer = window.setTimeout(finish, 260);
  }, [finish]);

  // drag to dismiss (phone layout only): follows the finger down, resists 0.2x upwards,
  // closes past 30% of the sheet height or on a quick flick (> 0.5 px/ms), otherwise springs back
  useEffect(() => {
    const d = ref.current, p = panel.current;
    if (!d || !p) return;
    const scrim = d.querySelector<HTMLElement>('.scrim');
    const body = p.querySelector<HTMLElement>('.s-body');
    let y0 = 0, x0 = 0, off = 0, lastY = 0, lastT = 0, v = 0, h = 1;
    let mode: 'none' | 'maybe' | 'drag' = 'none';
    const set = (y: number) => {
      off = y;
      p.style.transform = `translateY(${y}px)`;
      if (scrim) scrim.style.opacity = String(Math.max(0, Math.min(1, 1 - y / h)));
    };
    const reset = () => {
      delete d.dataset.dragging;
      p.style.transform = ''; if (scrim) scrim.style.opacity = '';
    };
    const start = (e: TouchEvent) => {
      mode = 'none';
      if (state.current.closing || e.touches.length !== 1 || !window.matchMedia('(max-width: 899px)').matches) return;
      const t = e.target as HTMLElement;
      if (t.closest('input, textarea, select, canvas, [data-noswipe], .tv-lightweight-charts')) return;
      const onHandle = !!t.closest('.grab, .s-head');
      const onTop = !!body && body.contains(t) && body.scrollTop <= 0;
      if (!onHandle && !onTop) return;
      y0 = lastY = e.touches[0].clientY; x0 = e.touches[0].clientX; lastT = e.timeStamp; v = 0; off = 0;
      h = p.getBoundingClientRect().height || 1;
      mode = onHandle ? 'drag' : 'maybe';
      if (mode === 'drag') d.dataset.dragging = 'true';
    };
    const move = (e: TouchEvent) => {
      if (mode === 'none') return;
      const y = e.touches[0].clientY, dy = y - y0;
      if (mode === 'maybe') {
        // from the content: only a downward pull at the top takes over; anything else is a normal scroll
        if (Math.abs(dy) < 6 && Math.abs(e.touches[0].clientX - x0) < 6) return;
        if (dy <= 0 || Math.abs(e.touches[0].clientX - x0) > dy || (body && body.scrollTop > 0)) { mode = 'none'; return; }
        mode = 'drag'; d.dataset.dragging = 'true';
      }
      e.preventDefault();
      const dt = e.timeStamp - lastT;
      if (dt > 0) v = 0.8 * ((y - lastY) / dt) + 0.2 * v;
      lastY = y; lastT = e.timeStamp;
      set(dy >= 0 ? dy : dy * 0.2);
    };
    const end = () => {
      if (mode !== 'drag') { mode = 'none'; return; }
      mode = 'none';
      if (off > h * 0.3 || (v > 0.5 && off > 0)) {
        // the exit animation starts where the finger let go
        p.style.setProperty('--drag-y', `${off}px`);
        d.style.setProperty('--scrim-o', scrim ? scrim.style.opacity || '1' : '1');
        delete d.dataset.dragging;
        close();
        return;
      }
      reset();   // springs back with the panel's transition (motion.css)
    };
    p.addEventListener('touchstart', start, { passive: true });
    p.addEventListener('touchmove', move, { passive: false });
    p.addEventListener('touchend', end); p.addEventListener('touchcancel', end);
    return () => {
      p.removeEventListener('touchstart', start); p.removeEventListener('touchmove', move);
      p.removeEventListener('touchend', end); p.removeEventListener('touchcancel', end);
    };
  }, [close]);

  return (
    <dialog ref={ref} className="sheet" data-closing={closing} onCancel={(e) => { e.preventDefault(); close(); }} aria-label={typeof title === 'string' ? title : undefined}>
      <div className="scrim" onClick={close} />
      <div ref={panel} className="panel-s" onAnimationEnd={(e) => { if (e.target === e.currentTarget && state.current.closing && e.animationName.endsWith('-out')) finish(); }}>
        <span className="grab" aria-hidden />
        <div className="s-head"><h2 style={{ minWidth: 0 }}>{title}</h2><button className="btn sm" onClick={close}>Tutup</button></div>
        <div className="s-body">{children}</div>
      </div>
    </dialog>
  );
}

/* --------------------------------------------------------------- toasts */
type ToastMsg = { id: number; text: string; kind: 'ok' | 'err'; out?: boolean };
let toastId = 0;
/** Short confirmation at the bottom of the screen (e.g. "Tersalin"). */
export function toast(text: string, kind: 'ok' | 'err' = 'ok') {
  if (typeof window === 'undefined') return;
  window.dispatchEvent(new CustomEvent('xau-toast', { detail: { id: ++toastId, text, kind } }));
}
export function Toaster() {
  const [list, setList] = useState<ToastMsg[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const m = (e as CustomEvent<ToastMsg>).detail;
      setList((l) => [...l.slice(-2), m]);
      setTimeout(() => setList((l) => l.map((x) => (x.id === m.id ? { ...x, out: true } : x))), 2400);
      setTimeout(() => setList((l) => l.filter((x) => x.id !== m.id)), 2650);
    };
    window.addEventListener('xau-toast', on);
    return () => window.removeEventListener('xau-toast', on);
  }, []);
  return (
    <div className="toasts" aria-live="polite" role="status">
      {list.map((t) => <div key={t.id} className={`toast ${t.kind}`} data-out={!!t.out}><span className="ti" aria-hidden>{t.kind === 'ok' ? '✓' : '!'}</span>{t.text}</div>)}
    </div>
  );
}

/** Copies text and confirms with a toast. */
export async function copyText(text: string, done = 'Tersalin') {
  try { await navigator.clipboard.writeText(text); toast(done); return true; }
  catch { toast('Gagal menyalin, salin manual', 'err'); return false; }
}
export function CopyButton({ text, label = 'Salin', done }: { text: string; label?: string; done?: string }) {
  const [ok, setOk] = useState(false);
  return <button className="btn sm" onClick={async () => { if (await copyText(text, done)) { setOk(true); setTimeout(() => setOk(false), 1600); } }}>{ok ? '✓ Tersalin' : label}</button>;
}

/** Marks an element once it scrolls into view: its entrance animations (motion.css, [data-anim]) wait until then,
 *  so charts further down the page draw in front of the user instead of while off screen.
 *  Safety net: 800 ms after mounting, a block that is on screen (or has no size to observe) is shown anyway. */
export function useSeen<T extends Element>(existing?: React.RefObject<T | null>, ready = true) {
  const own = useRef<T>(null);
  const ref = existing ?? own;
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const show = () => el.setAttribute('data-seen', '');
    if (typeof IntersectionObserver === 'undefined') { show(); return; }
    const io = new IntersectionObserver((es) => {
      // a block taller than the screen counts as seen once a quarter of the screen shows it
      if (es.some((e) => e.isIntersecting && (e.intersectionRatio >= 0.08 || e.intersectionRect.height >= window.innerHeight * 0.25))) { show(); io.disconnect(); }
    }, { threshold: [0, 0.08] });
    io.observe(el);
    const t = window.setTimeout(() => {
      const r = el.getBoundingClientRect();
      if (r.height === 0 || (r.top < window.innerHeight && r.bottom > 0)) { show(); io.disconnect(); }
    }, 800);
    return () => { io.disconnect(); window.clearTimeout(t); };
  }, [ref, ready]);
  return ref;
}

/** Live number whose background briefly tints green / red when it ticks up / down. The span stays the same element
 *  (children never remount); alternating data-tick restarts the CSS pulse (motion.css .flash). */
export function Flash({ value, children }: { value: number | null | undefined; children: React.ReactNode }) {
  const prev = useRef(value);
  const [tick, setTick] = useState<{ n: number; dir: 'up' | 'down' | null }>({ n: 0, dir: null });
  useEffect(() => {
    const a = prev.current, b = value;
    prev.current = value;
    if (a == null || b == null || !Number.isFinite(a) || !Number.isFinite(b) || Math.abs(b - a) < 0.005) return;
    setTick((t) => ({ n: t.n + 1, dir: b > a ? 'up' : 'down' }));
  }, [value]);
  return <span className="flash" data-dir={tick.dir ?? undefined} data-tick={tick.n ? (tick.n % 2 ? 'a' : 'b') : undefined}>{children}</span>;
}

/** Headline number. The first render shows the real value (it never counts up from $0); later changes of the same
 *  figure tween between the two real values in at most 240 ms. Screen readers get the final value only. */
export function CountUp({ value, format, ms = 240 }: { value: number; format: (n: number) => string; ms?: number }) {
  const [shown, setShown] = useState(value);
  const cur = useRef(value);
  useEffect(() => {
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const a = cur.current, b = value, dur = Math.min(ms, 240);
    const jump = () => { cur.current = b; setShown(b); };
    if (reduce || dur <= 0 || !Number.isFinite(a) || !Number.isFinite(b) || a === b) { jump(); return; }
    let raf = 0; const t0 = performance.now();
    const tick = (t: number) => {
      const k = Math.min(1, (t - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      cur.current = k >= 1 ? b : a + (b - a) * e;
      setShown(cur.current);
      if (k < 1) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => { cancelAnimationFrame(raf); };
  }, [value, ms]);
  return <><span className="sr-only">{format(value)}</span><span aria-hidden>{format(shown)}</span></>;
}

/** Which way a keyed pane travels when `value` changes (market switch): 'left' when the new value sits later in
 *  `order` (it comes in from the right), 'right' when earlier. Nothing while the page settles (first 400 ms),
 *  so a stored choice restored on load does not slide in. Use as data-dir on `.market-pane` (motion.css). */
export function usePaneDir<T>(value: T, order: readonly T[]): 'left' | 'right' | undefined {
  const [armed, setArmed] = useState(false);
  const [s, setS] = useState<{ v: T; dir?: 'left' | 'right' }>({ v: value });
  useEffect(() => { const t = window.setTimeout(() => setArmed(true), 400); return () => window.clearTimeout(t); }, []);
  if (s.v !== value) {
    const dir = armed ? (order.indexOf(value) > order.indexOf(s.v) ? 'left' : 'right') : undefined;
    setS({ v: value, dir });
    return dir;
  }
  return s.dir;
}
