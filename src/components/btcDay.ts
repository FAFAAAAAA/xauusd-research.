'use client';
import { useEffect, useState } from 'react';

/* Bitcoin's rolling 24h move: % change vs the closed 1h candle 24 hours earlier (exact match to snr_bot.py btc_24h & P12S -3% gate).
 * One shared poll every 3 s for every component that shows it (office board, Trade page). */
export type BtcDay = { price: number; open: number; pct: number; at: number };

let cur: BtcDay | null = null;
const subs = new Set<(v: BtcDay | null) => void>();
let timer = 0;

const H24 = 24 * 3_600_000;

async function poll() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  const q = 'symbol=BTCUSDT&interval=1h&limit=26';
  const rows = await Promise.any([
    fetch(`https://fapi.binance.com/fapi/v1/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())),
    fetch(`https://data-api.binance.vision/api/v3/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())),
  ]).catch(() => null);
  if (!Array.isArray(rows) || rows.length < 25) return;
  const last = rows[rows.length - 1];
  const price = Number(last?.[4]);
  const targetOpen = Number(last?.[0]) - H24;
  const ref = rows.find((r: unknown[]) => Number(r?.[0]) === targetOpen) ?? rows[rows.length - 25];
  const open = Number(ref?.[4]);
  if (!(open > 0) || !(price > 0)) return;
  cur = { price, open, pct: ((price - open) / open) * 100, at: Date.now() };
  for (const f of subs) f(cur);
}

export function useBtcDay(): BtcDay | null {
  const [v, setV] = useState<BtcDay | null>(cur);
  useEffect(() => {
    subs.add(setV);
    if (subs.size === 1) { poll(); timer = window.setInterval(poll, 3000); }
    else if (cur) setV(cur);
    const vis = () => { if (document.visibilityState === 'visible') poll(); };
    document.addEventListener('visibilitychange', vis);
    return () => {
      subs.delete(setV); document.removeEventListener('visibilitychange', vis);
      if (!subs.size) { window.clearInterval(timer); timer = 0; }
    };
  }, []);
  return v;
}

export const pctText = (p: number) => `${p > 0 ? '+' : p < 0 ? '−' : ''}${Math.abs(p).toFixed(2)}%`;
