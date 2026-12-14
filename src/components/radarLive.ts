'use client';
/* The radar list exactly as the owner sees it (bot 2026.12.14.2): the shared feed (radarStore) + live Binance prices each second,
 * with the display rules of radar-gauge applied (P12S within 0.35 ATR of the 10-candle H4 low, SQZ-A within 1.2 ATR of the 24 h high;
 * OB only very close to its candle, kept for old cached lists). Each item keeps fundOk, so radarGauge holds a coin whose dual
 * funding gate fails. Used by the Trade page radar AND the office wall board, so both always show the same coins. */
import { useEffect, useMemo, useState } from 'react';
import { radarDist, radarShow } from '@/lib/core/radar-gauge';
import { useLivePrices } from './liveTicks';
import { useRadar, type RadarItemView, type RadarView } from './radarStore';

type ObCandle = { hi: number; lo: number; t: number };
const obCache = new Map<string, ObCandle | null>();   // the OB candle never changes: one fetch per setup per page load
const obKey = (x: RadarItemView) => `${x.sym}:${x.at}:${x.side}`;

/** the OB candle on H1 (wick to wick): the last opposite candle before the BOS whose body is the reported zone */
async function fetchObCandle(x: RadarItemView): Promise<ObCandle | null> {
  if (!x.at || !x.zt || !x.zb) return null;
  try {
    const r = await fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${x.sym}&interval=1h&endTime=${x.at}&limit=8`);
    const rows = r.ok ? await r.json() : null; if (!Array.isArray(rows)) return null;
    const cs = rows.map((k: any[]) => ({ t: Number(k[0]), o: Number(k[1]), hi: Number(k[2]), lo: Number(k[3]), c: Number(k[4]) })).filter((k) => k.t < (x.at as number)).reverse();
    const opp = (k: { o: number; c: number }) => (x.side === 'BUY' ? k.c < k.o : k.c > k.o), tol = x.zt * 1e-6;
    const k = cs.find((k) => opp(k) && Math.abs(Math.max(k.o, k.c) - (x.zt as number)) <= tol && Math.abs(Math.min(k.o, k.c) - (x.zb as number)) <= tol) ?? cs.find(opp);
    return k ? { hi: k.hi, lo: k.lo, t: k.t } : null;
  } catch { return null; }
}

export function useRadarItems(): { view: RadarView | null; err: boolean; items: RadarItemView[] } {
  const { view, err } = useRadar();
  const live = useLivePrices(view?.items.map((x) => x.sym) ?? []);
  const [obTick, setObTick] = useState(0);
  useEffect(() => {
    const todo = (view?.items ?? []).filter((x) => x.strat === 'ob' && !obCache.has(obKey(x)));
    if (!todo.length) return;
    let off = false;
    for (const x of todo) obCache.set(obKey(x), null);
    Promise.all(todo.map(async (x) => { obCache.set(obKey(x), await fetchObCandle(x)); })).then(() => { if (!off) setObTick((n) => n + 1); });
    return () => { off = true; };
  }, [view]);
  const items = useMemo(() => (view?.items ?? []).map((x0) => {
    const ob = x0.strat === 'ob' ? obCache.get(obKey(x0)) : null;
    const x = ob ? { ...x0, zh: ob.hi, zl: ob.lo, zts: ob.t } : x0;
    const p = live[x.sym];
    return p == null ? (ob ? { ...x, dist: radarDist(x, x.price) } : x) : { ...x, price: p, dist: radarDist(x, p) };
  }).filter(radarShow), [view, live, obTick]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { view, err, items };
}
