'use client';
/* The radar list exactly as the owner sees it (bot 2026.12.18.3): one shared feed (radarStore) + shared live Binance Futures
 * prices (liveTicks + btcDay), with identical cooldown, held flags, P12S Body H4 (bodyAtr/br4), and sort order applied ONCE.
 * Used by BOTH the Trade page Radar AND the Kantor (OfficeDock/Office) wall board so they can NEVER disagree. */
import { useEffect, useMemo, useState } from 'react';
import { compareRadar, radarDist, radarShow } from '@/lib/core/radar-gauge';
import type { JournalTrade } from '@/lib/core/journal';
import { coinOf } from './TradeMeta';
import { useLivePrices } from './liveTicks';
import { useBtcDay } from './btcDay';
import { useRadar, type RadarItemView, type RadarView } from './radarStore';

type ObCandle = { hi: number; lo: number; t: number };
const obCache = new Map<string, ObCandle | null>();   // the OB candle never changes: one fetch per setup per page load
const obKey = (x: RadarItemView) => `${x.sym}:${x.at}:${x.side}`;

const fmtCd = (ms: number) => {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}j ${m % 60}m` : `${m}m`;
};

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

export function useRadarItems(trades?: readonly JournalTrade[]): { view: RadarView | null; err: boolean; items: RadarItemView[] } {
  const { view, err } = useRadar();
  const btcDay = useBtcDay();
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);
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

  // Active 4h coin cooldown map from journal entries (identical on both Kantor and Trade)
  const cdMap = useMemo(() => {
    const out: Record<string, number> = {};
    for (const t of trades ?? []) {
      if (t.strategy !== 'xs' && t.strategy !== 'xb') continue;
      const c = coinOf(t); if (!c || !t.openedAt) continue;
      const rem = t.openedAt + 4 * 3_600_000 - nowMs;
      if (rem > 0) {
        const k = `${t.strategy}:${c}USDT`;
        if (!out[k] || rem > out[k]) out[k] = rem;
      }
    }
    return out;
  }, [trades, nowMs]);

  // Recompute BTC 24h, 4h & H1 EMA20/EMA50 distances from the EXACT same live Futures BTCUSDT price as btcDay
  const liveView = useMemo<RadarView | null>(() => {
    if (!view) return null;
    const bp = btcDay?.price ?? live['BTCUSDT'];
    if (bp == null || !(bp > 0)) return view;
    const ref24 = btcDay?.ref24 ?? view.btcRef24 ?? null;
    const btcDrop = ref24 && ref24 > 0 ? bp / ref24 - 1 : view.btcDrop;
    const btcRet4 = view.btcRef4 && view.btcRef4 > 0 ? bp / view.btcRef4 - 1 : view.btcRet4;
    const e50Live = view.btcEma50 && view.btcEma50 > 0 ? (2 / 51) * bp + (49 / 51) * view.btcEma50 : null;
    const e20Live = view.btcEma20 && view.btcEma20 > 0 ? (2 / 21) * bp + (19 / 21) * view.btcEma20 : null;
    const btcDistEma50 = e50Live ? bp / e50Live - 1 : (view.btcDistEma50 ?? null);
    const btcDistEma20 = e20Live ? bp / e20Live - 1 : (view.btcDistEma20 ?? null);
    const btcUp = btcRet4 != null ? (btcRet4 > 0 && btcDistEma20 != null && btcDistEma20 > 0) : view.btcUp;
    const confirm = view.confirm ? { ...view.confirm, btcRet4: btcRet4 ?? view.confirm.btcRet4 } : view.confirm;
    return { ...view, btcDrop, btcRet4, btcDistEma20, btcDistEma50, btcUp, confirm };
  }, [view, live, btcDay]);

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
      const cdMs = cdMap[`${x.strat}:${x.sym}`];
      const cdHeld = cdMs ? `Cooldown aktif (sisa ${fmtCd(cdMs)})` : undefined;
      if (x.strat === 'xs') {
        const held = cdHeld
          ?? (btcDrop != null && btcDrop < -0.03 ? 'Ditahan: BTC turun lebih dari 3% dalam 24 jam'
          : btcDistEma50 != null && btcDistEma50 >= 0 ? `Ditahan: BTC H1 di atas EMA50 (+${(btcDistEma50 * 100).toFixed(2).replace('.', ',')}%)`
          : topHeld ? `Ditahan: L/S top trader BTC ${(cf!.top as number).toFixed(2).replace('.', ',')} di bawah 1,15`
          : x.fundOk === false ? 'Ditahan: funding negatif (P12S butuh settled & berjalan ≥ 0)' : undefined);
        const h4o = x.h4Open ?? null;
        const bodyAtr = h4o != null && price != null && x.atr > 0 ? (h4o - price) / x.atr : (x.bodyAtr ?? null);
        const hi4 = x.h4Hi3 != null && price != null ? Math.max(x.h4Hi3, price) : null;
        const lo4 = x.h4Lo3 != null && price != null ? Math.min(x.h4Lo3, price) : null;
        const br4 = h4o != null && price != null && hi4 != null && lo4 != null && hi4 > lo4 ? (h4o - price) / (hi4 - lo4) : (x.br4 ?? null);
        return { ...x, price, dist, bodyAtr, br4, cdMs, held, conf: !held && x.fundOk === true && topOk && btcDistEma50 != null && btcDistEma50 < 0 };
      }
      if (x.strat === 'xb') {
        const held = cdHeld
          ?? (btcRet4 != null && btcRet4 <= 0 ? `Ditahan: BTC 4 jam ${(btcRet4 * 100).toFixed(2).replace('.', ',')}% (butuh > 0%)`
          : btcDistEma20 != null && btcDistEma20 <= 0 ? `Ditahan: BTC H1 di bawah EMA20 (${(btcDistEma20 * 100).toFixed(2).replace('.', ',')}%)`
          : x.fundOk === false ? 'Ditahan: funding positif (SQZ-A butuh settled & berjalan ≤ 0)' : undefined);
        return { ...x, price, dist, cdMs, held, conf: !held && x.fundOk === true && (btcRet4 != null && btcRet4 > 0) && btcDistEma20 != null && btcDistEma20 > 0 };
      }
      return { ...x, price, dist, cdMs };
    }).filter(radarShow).sort(compareRadar);
  }, [view, liveView, live, obTick, cdMap]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { view: liveView, err, items };
}
