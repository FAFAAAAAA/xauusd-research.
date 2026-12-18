'use client';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { warm } from '@/components/client';
import { useMarket } from '@/components/MarketSwitch';
import { Toaster } from '@/components/Status';

/* 9 Nov 2026: Trade is the main page; the other pages live in the three-line menu (one page at a time, so nothing else loads
   in the background). The news page is no longer in the menu. */
const LINKS = [
  { href: '/', label: 'Kantor' },
  { href: '/trade', label: 'Trade' },
  { href: '/analytics', label: 'Backtest' },
  { href: '/calculator', label: 'Kalkulator' },
  { href: '/settings', label: 'Atur' },
] as const;

export default function Shell({ children, showLogout = false }: { children: React.ReactNode; showLogout?: boolean }) {
  const path = usePathname();
  const [pending, setPending] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  useEffect(() => { setPending(null); setMenuOpen(false); }, [path]);
  // the phone menu stays rendered (.is-open) while its exit plays, then leaves the layout
  const [menuShown, setMenuShown] = useState(false);
  if (menuOpen && !menuShown) setMenuShown(true);
  useEffect(() => {
    if (menuOpen || !menuShown) return;
    const t = window.setTimeout(() => setMenuShown(false), 160);
    return () => window.clearTimeout(t);
  }, [menuOpen, menuShown]);
  const toggleRef = useRef<HTMLButtonElement>(null);
  // Escape closes the menu and puts focus back on the menu button
  useEffect(() => {
    if (!menuOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') { setMenuOpen(false); toggleRef.current?.focus(); } };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [menuOpen]);
  // after the first page shows: prepare the other pages and their data, so switching is instant
  const router = useRouter();
  // opening the app always starts in the office;
  // iOS otherwise resumes on the last page (usually Trade)
  useEffect(() => {
    try {
      if (!sessionStorage.getItem('xau_booted')) { sessionStorage.setItem('xau_booted', '1'); if (window.location.pathname !== '/') router.replace('/'); }
    } catch { /* storage blocked: nothing to do */ }
    // leaving the app (home button / app switcher) puts it back on the office, so it always opens there
    const standalone = window.matchMedia?.('(display-mode: standalone)').matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
    const vis = () => { if (standalone && document.visibilityState === 'hidden' && window.location.pathname !== '/') router.replace('/'); };
    document.addEventListener('visibilitychange', vis);
    return () => document.removeEventListener('visibilitychange', vis);
  }, [router]);
  useEffect(() => {
    // the installed app keeps its shell in a service worker, so the next opening is instant
    if ('serviceWorker' in navigator && window.location.hostname !== 'localhost') navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' }).then((r) => r.update()).catch(() => {});
    // a new deploy: reload by itself (when the app comes back to the front, and every 3 minutes), so changes show up without reinstalling.
    // Skip reload while a modal/sheet is open or the user is actively typing in an input so unsaved edits are never wiped.
    let build = '';
    const isEditing = () => {
      if (document.querySelector('dialog[open], .sh-back, .sheet')) return true;
      const el = document.activeElement;
      return !!el && /^(INPUT|TEXTAREA|SELECT)$/.test(el.tagName);
    };
    const check = () => fetch('/api/version', { cache: 'no-store' }).then((r) => r.json()).then((j) => {
      const v = String(j?.data?.build ?? ''); if (!v) return;
      if (build && v !== build) { if (!isEditing()) window.location.reload(); } else build = v;
    }).catch(() => {});
    check();
    const vt = window.setInterval(check, 180_000);
    const onVis = () => { if (document.visibilityState === 'visible') check(); };
    document.addEventListener('visibilitychange', onVis);
    // prepare the other pages later on the office screen, so it gets the network first
    const id = window.setTimeout(() => {
      for (const l of LINKS) router.prefetch(l.href);
      warm(['/api/live', '/api/settings', '/api/analytics']);
    }, window.location.pathname === '/' ? 5000 : 1200);
    return () => { window.clearTimeout(id); window.clearInterval(vt); document.removeEventListener('visibilitychange', onVis); };
  }, [router]);
  // swipe gestures (anywhere on the screen, not only the edge):
  //  - Trade page: swipe left = Forex, swipe right = Crypto (the page follows the finger)
  //  - other pages: swipe right = back (the installed iPhone app has no browser back gesture)
  // Not started on charts, the calendar, inputs, open sheets or anything that scrolls sideways.
  const pageRef = useRef<HTMLDivElement>(null);
  const [market, setMarket] = useMarket();
  const gesture = useRef({ path, market, setMarket, menuOpen, setMenuOpen });
  gesture.current = { path, market, setMarket, menuOpen, setMenuOpen };
  useEffect(() => {
    let x0 = 0, y0 = 0, t0 = 0, dx = 0, on = false, locked = false;
    const set = (v: number, anim: boolean) => {
      const e = pageRef.current; if (!e) return;
      e.style.transition = anim ? 'transform .2s cubic-bezier(.2,.8,.2,1), opacity .2s ease' : 'none';
      e.style.transform = v ? `translateX(${v}px)` : ''; e.style.opacity = v ? String(1 - Math.min(0.35, Math.abs(v) / 700)) : '';
    };
    const blocked = (n: EventTarget | null) => {
      for (let el = n as HTMLElement | null; el && el !== document.body; el = el.parentElement) {
        if (el.matches('canvas, input, textarea, select, dialog, [data-noswipe], .tv-lightweight-charts')) return true;
        if (el.scrollWidth > el.clientWidth + 2 && /(auto|scroll)/.test(getComputedStyle(el).overflowX)) return true;
      }
      return false;
    };
    const start = (e: TouchEvent) => {
      // in Safari (not the installed app) the very left edge belongs to Safari's own back gesture
      const standalone = (navigator as unknown as { standalone?: boolean }).standalone === true || window.matchMedia('(display-mode: standalone)').matches;
      on = e.touches.length === 1 && (standalone || e.touches[0].clientX > 30) && !document.querySelector('dialog[open]') && !blocked(e.target);
      locked = false; dx = 0; const t = e.touches[0]; x0 = t.clientX; y0 = t.clientY; t0 = Date.now();
    };
    const move = (e: TouchEvent) => {
      if (!on) return;
      const t = e.touches[0], mx = t.clientX - x0, my = Math.abs(t.clientY - y0);
      if (!locked) {
        if (my > 10 && my > Math.abs(mx)) { on = false; return; }    // vertical scroll wins
        if (Math.abs(mx) < 8) return;
        locked = true;
      }
      const g = gesture.current, onTrade = g.path.startsWith('/trade');
      // allowed directions: Trade = towards the other market; elsewhere = right (back)
      const ok = g.menuOpen ? mx < 0 : onTrade ? (g.market === 'crypto' ? true : mx > 0) : mx > 0;   // Trade · Crypto: right goes back to the office
      dx = mx; set(ok ? mx * 0.9 : mx * 0.15, false); e.preventDefault();
    };
    const end = () => {
      if (!on) return; on = false;
      if (!locked) return;
      const g = gesture.current, onTrade = g.path.startsWith('/trade');
      const fast = Math.abs(dx) > 30 && Math.abs(dx) / Math.max(1, Date.now() - t0) > 0.35;
      const far = Math.abs(dx) > Math.min(110, window.innerWidth * 0.28);
      if (!(fast || far)) { set(0, true); return; }
      if (g.menuOpen) { set(0, true); if (dx < 0) g.setMenuOpen(false); return; }      // menu open: swipe left closes it
      if (onTrade && g.market === 'crypto' && dx > 0) { set(window.innerWidth, true); router.push('/'); window.setTimeout(() => set(0, false), 260); return; }   // leftmost screen: swipe right = the office
      if (onTrade) {
        const next = dx < 0 ? 'forex' : 'crypto';
        if (next === g.market) { set(0, true); return; }
        g.setMarket(next);
        set(0, true);   // the page settles back; the new market's pane slides in from the swipe side (.market-pane)
        return;
      }
      if (dx <= 0) { set(0, true); return; }
      set(window.innerWidth, true);
      if (window.history.length > 1) router.back(); else router.push('/trade');
      window.setTimeout(() => set(0, false), 260);
    };
    document.addEventListener('touchstart', start, { passive: true });
    document.addEventListener('touchmove', move, { passive: false });
    document.addEventListener('touchend', end); document.addEventListener('touchcancel', end);
    return () => { document.removeEventListener('touchstart', start); document.removeEventListener('touchmove', move); document.removeEventListener('touchend', end); document.removeEventListener('touchcancel', end); };
  }, [router]);
  const cur = pending ?? path;
  const active = (href: string) => (href === '/' ? cur === '/' : cur.startsWith(href));
  // desktop nav: one dot slides under the active link (same craft as <Seg>)
  const navRef = useRef<HTMLElement>(null);
  const indRef = useRef<HTMLSpanElement>(null);
  const indReady = useRef(false);
  const placeInd = useCallback(() => {
    const n = navRef.current, i = indRef.current;
    if (!n || !i) return;
    const a = n.querySelector<HTMLAnchorElement>('a[aria-current="page"]');
    if (!a || !a.offsetWidth) { i.style.opacity = '0'; indReady.current = false; return; }
    i.dataset.ready = String(indReady.current);
    i.style.opacity = '1';
    i.style.transform = `translateX(${a.offsetLeft + a.offsetWidth / 2 - 2}px)`;
    indReady.current = true;
  }, []);
  useLayoutEffect(placeInd, [placeInd, cur]);
  useEffect(() => {
    const n = navRef.current;
    if (typeof ResizeObserver === 'undefined' || !n) return;
    const ro = new ResizeObserver(() => { indReady.current = false; placeInd(); });   // resize: jump, do not slide
    ro.observe(n);
    return () => ro.disconnect();
  }, [placeInd]);
  const go = (href: string) => () => {
    setMenuOpen(false);
    if (href !== path) setPending(href);
    window.scrollTo({ top: 0, behavior: 'instant' as ScrollBehavior });
  };
  const logout = async () => {
    await fetch('/api/auth/logout', { method: 'POST' });
    window.location.href = '/login';
  };
  // the home screen is only the office, full screen (swipe sideways to open Trade)
  if (path === '/') return <>{children}<Toaster /></>;
  return (
    <div className="shell apple-shell">
      <a href="#main-content" className="skip-link">Lewati ke konten</a>
      <div className="apple-menu-scrim" data-open={menuOpen} onClick={() => setMenuOpen(false)} aria-hidden />
      <header className="apple-topbar">
        <div className="apple-topbar-inner">
          <Link href="/" className="apple-brand" aria-label="Kantor" onClick={go('/')}>
            <span className="apple-brand-symbol" aria-hidden>Au</span>
          </Link>
          <nav ref={navRef} className="apple-nav-links has-ind" aria-label="Navigasi utama">
            <span ref={indRef} className="apple-nav-ind" data-ready="false" aria-hidden />
            {LINKS.map((item) => (
              <Link key={item.href} href={item.href} aria-current={active(item.href) ? 'page' : undefined} onClick={go(item.href)}>
                {item.label}
              </Link>
            ))}
          </nav>
          <div className="apple-nav-actions">
            <button
              ref={toggleRef}
              type="button"
              className={'apple-menu-toggle' + (menuOpen ? ' is-open' : '')}
              aria-label={menuOpen ? 'Tutup menu' : 'Buka menu'}
              aria-expanded={menuOpen}
              aria-controls="apple-mobile-menu"
              onClick={() => setMenuOpen((v) => !v)}
            ><span /><span /><span /></button>
          </div>
        </div>
        <nav id="apple-mobile-menu" className={'apple-mobile-menu' + (menuShown ? ' is-open' : '')} data-open={menuOpen} aria-label="Menu mobile" aria-hidden={!menuOpen} inert={!menuOpen}>
          {LINKS.map((item) => <Link key={item.href} href={item.href} onClick={go(item.href)} aria-current={active(item.href) ? 'page' : undefined}>{item.label}<span aria-hidden>↗</span></Link>)}
        </nav>
      </header>
      <main id="main-content" className="main" aria-busy={pending ? true : undefined}>
        {/* the research-flow / research-section wrappers carry the page styles (pills, cards, radii) */}
        <div className="page" ref={pageRef}><div className="research-flow"><section className="research-section"><div className="tool-content"><div key={path} className="route">{children}</div></div></section></div></div>
        {showLogout ? <div className="mobile-only-logout"><button className="btn sm ghost" onClick={logout}>Keluar</button></div> : null}
      </main>
      <footer className="apple-site-footer">
        <span>© q</span>
        {showLogout ? <button className="apple-logout" onClick={logout}>Keluar</button> : null}
      </footer>
      <Toaster />
    </div>
  );
}
