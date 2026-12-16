'use client';
/* The radar list exactly as the owner sees it (bot 2026.12.16.2): the shared feed (radarStore) + live Binance prices each second,
 * with the display rules of radar-gauge applied (P12S-HF within 0.35 ATR of the 6-candle H4 low, SQZ-A within 1.2 ATR of the 24 h high;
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
  const syms = useMemo(() => {
    const list = (view?.items ?? []).map((x) => x.sym);
    if (view && !list.includes('BTCUSDT')) list.push('BTCUSDT');
    return list;
  }, [view]);
  const live = useLivePrices(syms);
  const [obTick, setObTick] = useState(0);
  useEffect(() => {
    const todo = (view?.items ?? []).filter((x) => x.strat === 'ob' && !obCache.has(obKey(x)));
    if (!todo.length) return;
    let off = false;
    for (const x of todo) obCache.set(obKey(x), null);
    Promise.all(todo.map(async (x) => { obCache.set(obKey(x), await fetchObCandle(x)); })).then(() => { if (!off) setObTick((n) => n + 1); });
    return () => { off = true; };
  }, [view]);
  // Recompute BTC 24h, 4h & H1 EMA20/EMA50 distances every second from the live BTCUSDT WebSocket ticker
  const liveView = useMemo<RadarView | null>(() => {
    if (!view) return null;
    const bp = live['BTCUSDT'];
    if (bp == null || !(bp > 0)) return view;
    const btcDrop = view.btcRef24 && view.btcRef24 > 0 ? bp / view.btcRef24 - 1 : view.btcDrop;
    const btcRet4 = view.btcRef4 && view.btcRef4 > 0 ? bp / view.btcRef4 - 1 : view.btcRet4;
    const e50Live = view.btcEma50 && view.btcEma50 > 0 ? (2 / 51) * bp + (49 / 51) * view.btcEma50 : null;
    const e20Live = view.btcEma20 && view.btcEma20 > 0 ? (2 / 21) * bp + (19 / 21) * view.btcEma20 : null;
    const btcDistEma50 = e50Live ? bp / e50Live - 1 : (view.btcDistEma50 ?? null);
    const btcDistEma20 = e20Live ? bp / e20Live - 1 : (view.btcDistEma20 ?? null);
    const btcUp = btcRet4 != null ? (btcRet4 > 0 && (btcDistEma20 == null || btcDistEma20 > 0)) : view.btcUp;
    const confirm = view.confirm ? { ...view.confirm, btcRet4: btcRet4 ?? view.confirm.btcRet4 } : view.confirm;
    return { ...view, btcDrop, btcRet4, btcDistEma20, btcDistEma50, btcUp, confirm };
  }, [view, live]);
  const items = useMemo(() => {
    const btcDrop = liveView?.btcDrop ?? null;
    const btcRet4 = liveView?.btcRet4 ?? null;
    const btcDistEma50 = liveView?.btcDistEma50 ?? null;
    const btcDistEma20 = liveView?.btcDistEma20 ?? null;
    const cf = liveView?.confirm;
    const cfOn = cf?.on !== false;
    const topHeld = cfOn && cf?.top != null && cf.top < 1.15;
    const topOk = !cfOn || (cf?.top != null && cf.top >= 1.15);
    return (view?.items ?? []).map((x0) => {
      const ob = x0.strat === 'ob' ? obCache.get(obKey(x0)) : null;
      const x = ob ? { ...x0, zh: ob.hi, zl: ob.lo, zts: ob.t } : x0;
      const p = live[x.sym];
      const price = p ?? x.price;
      const dist = p == null ? (ob ? radarDist(x, x.price) : x.dist) : radarDist(x, p);
      if (x.strat === 'xs') {
        const held = btcDrop != null && btcDrop < -0.03 ? 'Ditahan: BTC turun lebih dari 3% dalam 24 jam'
          : btcDistEma50 != null && btcDistEma50 >= 0 ? `Ditahan: BTC H1 di atas EMA50 (+${(btcDistEma50 * 100).toFixed(2).replace('.', ',')}%)`
          : topHeld ? `Ditahan: L/S top trader BTC ${(cf!.top as number).toFixed(2).replace('.', ',')} di bawah 1,15`
          : x.fundOk === false ? 'Ditahan: funding negatif (P12S butuh settled & berjalan ≥ 0)' : undefined;
        return { ...x, price, dist, held, conf: !held && x.fundOk === true && topOk && (btcDistEma50 == null || btcDistEma50 < 0) };
      }
      if (x.strat === 'xb') {
        const held = btcRet4 != null && btcRet4 <= 0 ? `Ditahan: BTC 4 jam ${(btcRet4 * 100).toFixed(2).replace('.', ',')}% (butuh > 0%)`
          : btcDistEma20 != null && btcDistEma20 <= 0 ? `Ditahan: BTC H1 di bawah EMA20 (${(btcDistEma20 * 100).toFixed(2).replace('.', ',')}%)`
          : x.fundOk === false ? 'Ditahan: funding positif (SQZ-A butuh settled & berjalan ≤ 0)' : undefined;
        return { ...x, price, dist, held, conf: !held && x.fundOk === true && (btcRet4 != null && btcRet4 > 0) && (btcDistEma20 == null || btcDistEma20 > 0) };
      }
      return { ...x, price, dist };
    }).filter(radarShow);
  }, [view, liveView, live, obTick]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { view: liveView, err, items };
}
