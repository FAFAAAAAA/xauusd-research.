'use client';
import { useEffect, useState } from 'react';

/* Bitcoin's move today (00:00 UTC daily open) + rolling 24h move (exact match to snr_bot.py btc_24h & P12S -3% gate).
 * One shared poll every 3 s for every component that shows it (office board, Trade page). */
export type BtcDay = { price: number; open: number; pct: number; pct24: number | null; at: number };

let cur: BtcDay | null = null;
const subs = new Set<(v: BtcDay | null) => void>();
let timer = 0;

const H24 = 24 * 3_600_000;

async function fetchK(q: string) {
  return Promise.any([
    fetch(`https://fapi.binance.com/fapi/v1/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())),
    fetch(`https://data-api.binance.vision/api/v3/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())),
  ]).catch(() => null);
}

async function poll() {
  if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return;
  const [dRows, hRows] = await Promise.all([
    fetchK('symbol=BTCUSDT&interval=1d&limit=1'),
    fetchK('symbol=BTCUSDT&interval=1h&limit=26'),
  ]);
  const dk = Array.isArray(dRows) ? dRows[dRows.length - 1] : null;
  const open = Number(dk?.[1]), dPrice = Number(dk?.[4]);
  let price = dPrice;
  let pct24: number | null = cur?.pct24 ?? null;
  if (Array.isArray(hRows) && hRows.length >= 25) {
    const last = hRows[hRows.length - 1];
    const hp = Number(last?.[4]);
    if (hp > 0) price = hp;
    const targetOpen = Number(last?.[0]) - H24;
    const ref = hRows.find((r: unknown[]) => Number(r?.[0]) === targetOpen) ?? hRows[hRows.length - 25];
    const refClose = Number(ref?.[4]);
    if (refClose > 0 && price > 0) pct24 = ((price - refClose) / refClose) * 100;
  }
  if (!(open > 0) || !(price > 0)) return;
  cur = { price, open, pct: ((price - open) / open) * 100, pct24, at: Date.now() };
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
