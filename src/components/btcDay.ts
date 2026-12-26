'use client';
import { useEffect, useState } from 'react';
import { binanceStream, setLivePrice } from './liveTicks';

/* Bitcoin's move today (00:00 UTC daily open) + rolling 24h move, in step with the bot's next 15-minute check (P12S -5% gate).
 * Single Futures-first source (fapi.binance.com, Spot fallback only on error — never raced against Spot) + live
 * btcusdt@aggTrade WebSocket (every trade, drawn on the next frame) shared across Kantor, Trade, and Radar so all three always show the exact same number. */
export type BtcDay = { price: number; open: number; ref24: number | null; pct: number; pct24: number | null; at: number };

let cur: BtcDay | null = null;
const subs = new Set<(v: BtcDay | null) => void>();
let timer = 0;
let stopWs: (() => void) | null = null;
let wsFlush = 0;
let latestWsPx: number | null = null;
let wsDirty = false;

const H24 = 24 * 3_600_000;

/** Futures-first klines fetch (never races Futures against Spot, preventing random price/open jumps). */
async function fetchFuturesFirst(q: string) {
  try {
    const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?${q}`, { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j) && j.length) return j;
    }
  } catch { /* fall through to spot fallback only if futures unreachable */ }
  try {
    const r = await fetch(`https://data-api.binance.vision/api/v3/klines?${q}`, { signal: AbortSignal.timeout(6000) });
    if (r.ok) {
      const j = await r.json();
      if (Array.isArray(j) && j.length) return j;
    }
  } catch { /* ignore */ }
  return null;
}

function emit(next: BtcDay) {
  cur = next;
  setLivePrice('BTCUSDT', next.price);
  for (const f of subs) f(cur);
}

async function pollRefs() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  const [dRows, hRows] = await Promise.all([
    fetchFuturesFirst('symbol=BTCUSDT&interval=1d&limit=1'),
    fetchFuturesFirst('symbol=BTCUSDT&interval=15m&limit=98'),
  ]);
  const dk = Array.isArray(dRows) ? dRows[dRows.length - 1] : null;
  const open = Number(dk?.[1]), dPrice = Number(dk?.[4]);
  let price = latestWsPx ?? dPrice;
  let ref24: number | null = cur?.ref24 ?? null;
  if (Array.isArray(hRows) && hRows.length >= 97) {
    const last = hRows[hRows.length - 1];
    const hp = Number(last?.[4]);
    if (!(price > 0) && hp > 0) price = hp;
    // Match snr_bot.py btc_now & radar.ts btcRef24: price 24 hours before the running 15-minute candle closes
    const targetOpen = Number(last?.[0]) - H24;
    const ref = hRows.find((r: unknown[]) => Number(r?.[0]) === targetOpen) ?? hRows[hRows.length - 97];
    const refClose = Number(ref?.[4]);
    if (refClose > 0) ref24 = refClose;
  }
  if (!(open > 0) || !(price > 0)) return;
  const pct24 = ref24 && ref24 > 0 ? ((price - ref24) / ref24) * 100 : null;
  emit({ price, open, ref24, pct: ((price - open) / open) * 100, pct24, at: Date.now() });
}

function flushWs() {
  wsDirty = false; wsFlush = 0;
  if (!cur || latestWsPx == null) return;
  const p = latestWsPx;
  const pct24 = cur.ref24 && cur.ref24 > 0 ? ((p - cur.ref24) / cur.ref24) * 100 : cur.pct24;
  emit({ ...cur, price: p, pct: ((p - cur.open) / cur.open) * 100, pct24, at: Date.now() });
}

function startShared() {
  pollRefs();
  timer = window.setInterval(pollRefs, 30_000);
  stopWs = binanceStream(['btcusdt@aggTrade'], (_s, d) => {   // every trade (futures miniTicker only pushes every 2 s)
    const c = Number(d?.p);
    if (Number.isFinite(c) && c > 0) {
      latestWsPx = c;
      setLivePrice('BTCUSDT', c);
      if (!wsDirty) { wsDirty = true; wsFlush = window.requestAnimationFrame(flushWs); }   // show each tick on the next frame
    }
  });
}

function stopShared() {
  window.clearInterval(timer); timer = 0;
  window.cancelAnimationFrame(wsFlush); wsFlush = 0; wsDirty = false;
  if (stopWs) { stopWs(); stopWs = null; }
}

export function useBtcDay(): BtcDay | null {
  const [v, setV] = useState<BtcDay | null>(cur);
  useEffect(() => {
    subs.add(setV);
    if (subs.size === 1) startShared();
    else if (cur) setV(cur);
    const vis = () => { if (document.visibilityState === 'visible') pollRefs(); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      subs.delete(setV); document.removeEventListener('visibilitychange', vis);
      if (!subs.size) stopShared();
    };
  }, []);
  return v;
}

export const pctText = (p: number) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(2)}%`;
