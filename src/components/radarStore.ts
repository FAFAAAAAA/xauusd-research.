'use client';
/* One shared Radar feed for the Trade page and the office (29 Nov 2026): one poller, the last answer kept in memory and in
 * localStorage (30 Nov: survives closing the app, so the office board is there at once on the next open; older than 12 h = dropped), so the card and the wall board show at once when a page opens (it was a spinner / an empty board until the
 * first slow call came back) and both always show the same list. */
import { useEffect, useState } from 'react';

export interface RadarItemView { sym: string; strat: 'xs' | 'xb' | 'l8' | 'ob'; side: 'BUY' | 'SELL'; level: number; trigger: number; sl: number; tp: number; atr: number; note: string; stage?: 'near' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready' | 'ob_limit' | 'ob_held'; at?: number; zt?: number; zb?: number; zh?: number; zl?: number; zts?: number; price: number | null; dist: number | null; status: string; held?: string; conf?: boolean }
/** live confirmation filters (bot confirm_live) and the L8 trigger */
export interface RadarConfirmView { on: boolean; top: number | null; retail: number | null; retailMean: number | null }
export interface RadarL8View { on: boolean; br2: number | null; div: number | null; ready: boolean }
export interface RadarView { bar: number; builtAt: number; items: RadarItemView[]; btcUp: boolean; btcDrop: number | null; confirm?: RadarConfirmView | null; l8?: RadarL8View | null; building?: boolean }
export interface RadarState { view: RadarView | null; err: boolean }

const KEY = 'radar-view-v7', MAX_AGE = 12 * 3_600_000;
let state: RadarState = { view: null, err: false };
if (typeof window !== 'undefined') try { const s = localStorage.getItem(KEY); const v = s ? JSON.parse(s) as RadarView & { savedAt?: number } : null; if (v && Date.now() - (v.savedAt ?? 0) < MAX_AGE) state = { view: v, err: false }; } catch { /* private mode / no storage */ }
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
  let next = 60_000;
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
