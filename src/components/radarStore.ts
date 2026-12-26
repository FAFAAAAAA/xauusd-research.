'use client';
/* One shared Radar feed for the Trade page and the office (29 Nov 2026): one poller, the last answer kept in memory and in
 * localStorage (30 Nov: survives closing the app, so the office board is there at once on the next open; older than 12 h = dropped), so the card and the wall board show at once when a page opens (it was a spinner / an empty board until the
 * first slow call came back) and both always show the same list. */
import { useEffect, useState } from 'react';
import type { XsWindow } from '@/lib/core/radar-gauge';

/** one radar coin (bot 2026.12.26.1). Keys stay 'xs' (P12S Direct SELL) and 'xb' (SQZ-A BUY) for the journal; 'l8' / 'ob' and the
 *  stages 'wait_green' / 'rtx' are retired and only kept so an old cached list still renders. */
export interface RadarItemView extends XsWindow {
  sym: string;
  strat: 'xs' | 'xb' | 'l8' | 'ob';
  side: 'BUY' | 'SELL';
  level: number;
  trigger: number;
  sl: number;
  tp: number;
  atr: number;
  note: string;
  stage?: 'near' | 'sqz' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready' | 'ob_limit' | 'ob_held';
  at?: number;
  zt?: number; zb?: number; zh?: number; zl?: number; zts?: number;
  price: number | null;
  dist: number | null;
  status: string;
  held?: string;
  conf?: boolean;
  /** dual funding gate: last settled rate, running estimate, and whether both pass (xs: both >= 0, xb: both <= 0; unread = fail) */
  fundSet?: number | null;
  fundCur?: number | null;
  fundOk?: boolean;
  /** SQZ-A, last 60 closed minutes: volume vs the 168 h average, taker-buy share of the quote volume, and green body/range ratio */
  vs1?: number | null;
  tbr1?: number | null;
  br1?: number | null;
  avgQv168?: number | null;
  /** P12S at the live price: fall of the last 2 hours in ATR14(H4) and as a share of their range, stop distance */
  bodyAtr?: number | null;
  br2h?: number | null;
  sd?: number | null;
  /** P12S: high and low of the running 15-minute candle that starts at `t`, only for coins that may be sold */
  bar?: { t: number; hi: number; lo: number } | null;
  /** P12S: end (ms) of the 4-hour pause after a break the bot has already looked at */
  pause?: number | null;
  /** P12S: long/short ratio of the coin's top-trader accounts */
  big?: number | null;
  /** SQZ-A: long/short ratio of all accounts, only read when the 20-day high is far */
  ls?: number | null;
  /** SQZ-A: 20-day high, and the first 45 minutes (closed) of the hour that the next 15-minute check looks at */
  hh20?: number | null;
  win?: { o: number; hi: number; lo: number; qv: number; tb: number } | null;
  /** cooldown remaining (ms; 4 h for both parts), populated identically for Kantor & Trade */
  cdMs?: number;
  /** P12S: rest of the 2 hours after the last SELL entry of any coin (ms) */
  gapMs?: number;
}
/** live orderflow filter: BTC top-trader L/S (P12S, with confirm_live) */
export interface RadarConfirmView { on: boolean; top: number | null }
export interface RadarL8View { on: boolean; br2: number | null; div: number | null; ready: boolean }
export interface RadarView {
  bar: number;
  builtAt: number;
  items: RadarItemView[];
  btcDrop: number | null;
  btcRef24?: number | null;
  btcEma20?: number | null;
  btcEma50?: number | null;
  btcDistEma20?: number | null;
  btcDistEma50?: number | null;
  /** 72 h returns of all liquid coins at the last full hour: median and 75th minus 25th percentile */
  market?: { median: number; spread: number; n: number } | null;
  confirm?: RadarConfirmView | null;
  l8?: RadarL8View | null;
  building?: boolean;
}
export interface RadarState { view: RadarView | null; err: boolean }

const KEY = 'radar-view-v13', MAX_AGE = 12 * 3_600_000;
let state: RadarState = { view: null, err: false };
if (typeof window !== 'undefined') try { localStorage.removeItem('radar-view-v12'); localStorage.removeItem('radar-view-v11'); const s = localStorage.getItem(KEY); const v = s ? JSON.parse(s) as RadarView & { savedAt?: number } : null; if (v && Date.now() - (v.savedAt ?? 0) < MAX_AGE) state = { view: v, err: false }; } catch { /* private mode / no storage */ }
const subs = new Set<(s: RadarState) => void>();
let timer = 0, busy = false, started = false, asked = 0;

function set(s: RadarState) {
  state = s; subs.forEach((f) => f(s));
  if (s.view) try { localStorage.setItem(KEY, JSON.stringify({ ...s.view, savedAt: Date.now() })); } catch { /* full / blocked */ }
}
async function load() {
  window.clearTimeout(timer);
  if (!subs.size) { started = false; return; }
  if (document.visibilityState !== 'visible') return;           // the visibilitychange listener loads again on return
  if (busy) return;
  busy = true; asked = Date.now();
  let next = 30_000;
  try {
    const r = await fetch('/api/radar', { cache: 'no-store', signal: AbortSignal.timeout(15_000) });
    const j = r.ok ? await r.json() : null;
    if (j?.ok) { set({ view: j.data, err: false }); if (j.data?.building) next = 10_000; }
    else { set({ view: state.view, err: true }); next = 8_000; }
  } catch { set({ view: state.view, err: true }); next = 8_000; }
  busy = false;
  if (subs.size) timer = window.setTimeout(load, next);
}
function onVis() { if (document.visibilityState === 'visible') load(); }

/** the radar list (last known at once, refreshed every minute; sooner while the server rebuilds or after a failed call) */
export function useRadar(): RadarState {
  const [s, setS] = useState<RadarState>({ view: null, err: false });   // same as the server render; the kept list comes in the effect
  useEffect(() => {
    subs.add(setS); setS(state);
    if (!started) { started = true; document.addEventListener('visibilitychange', onVis); window.addEventListener('pageshow', onVis); load(); }
    else if (!busy && (!state.view || Date.now() - asked > 30_000)) load();
    return () => { subs.delete(setS); if (!subs.size) { window.clearTimeout(timer); started = false; document.removeEventListener('visibilitychange', onVis); window.removeEventListener('pageshow', onVis); } };
  }, []);
  return s;
}
