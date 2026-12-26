'use client';
/* The radar list exactly as the owner sees it (bot 2026.12.26.1): one shared feed (radarStore) + shared live Binance Futures
 * prices (liveTicks + btcDay), with identical cooldown, held flags, P12S fall of the last 2 hours (bodyAtr/br2h), and sort order applied ONCE.
 * Used by BOTH the Trade page Radar AND the Kantor (OfficeDock/Office) wall board so they can NEVER disagree. */
import { useEffect, useMemo, useState } from 'react';
import { PAIR, compareRadar, pauseLeft, radarDist, radarShow, xbHeld, xsHeld, xsLive, type PairMarket } from '@/lib/core/radar-gauge';
import type { JournalTrade } from '@/lib/core/journal';
import { coinOf } from './TradeMeta';
import { getLiveRange, useLivePrices } from './liveTicks';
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

  // coin cooldowns from journal entries (4 h for both parts) and the 2 hours between two SELL entries (key 'xs'), counted like the bot: from the candle of the entry
  const cdMap = useMemo(() => {
    const out: Record<string, number> = {};
    const put = (k: string, ms: number) => { if (ms > (out[k] ?? 0)) out[k] = ms; };
    for (const t of trades ?? []) {
      if (t.strategy !== 'xs' && t.strategy !== 'xb') continue;
      const c = coinOf(t); if (!c || !t.openedAt) continue;
      put(`${t.strategy}:${c}USDT`, pauseLeft(t.openedAt, PAIR.cdH[t.strategy], nowMs));
      if (t.strategy === 'xs') put('xs', pauseLeft(t.openedAt, PAIR.gapH, nowMs));
    }
    return out;
  }, [trades, nowMs]);

  // Recompute BTC 24h and the EMA20/EMA50 distances from the EXACT same live Futures BTCUSDT price as btcDay
  const liveView = useMemo<RadarView | null>(() => {
    if (!view) return null;
    const bp = btcDay?.price ?? live['BTCUSDT'];
    if (bp == null || !(bp > 0)) return view;
    const ref24 = btcDay?.ref24 ?? view.btcRef24 ?? null;
    const btcDrop = ref24 && ref24 > 0 ? bp / ref24 - 1 : view.btcDrop;
    const e50Live = view.btcEma50 && view.btcEma50 > 0 ? (2 / 51) * bp + (49 / 51) * view.btcEma50 : null;
    const e20Live = view.btcEma20 && view.btcEma20 > 0 ? (2 / 21) * bp + (19 / 21) * view.btcEma20 : null;
    const btcDistEma50 = e50Live ? bp / e50Live - 1 : (view.btcDistEma50 ?? null);
    const btcDistEma20 = e20Live ? bp / e20Live - 1 : (view.btcDistEma20 ?? null);
    return { ...view, btcDrop, btcDistEma20, btcDistEma50 };
  }, [view, live, btcDay]);

  const items = useMemo(() => {
    const cf = liveView?.confirm;
    const m: PairMarket = {
      btcDrop: liveView?.btcDrop ?? null, btcDistEma50: liveView?.btcDistEma50 ?? null, btcDistEma20: liveView?.btcDistEma20 ?? null,
      topOn: cf?.on !== false, top: cf?.top ?? null, median: liveView?.market?.median ?? null, spread: liveView?.market?.spread ?? null,
    };
    return (view?.items ?? []).map((x0) => {
      const ob = x0.strat === 'ob' ? obCache.get(obKey(x0)) : null;
      const x = ob ? { ...x0, zh: ob.hi, zl: ob.lo, zts: ob.t } : x0;
      const p = live[x.sym];
      const price = p ?? x.price;
      const dist = p == null ? (ob ? radarDist(x, x.price) : x.dist) : radarDist(x, p);
      const cdMs = Math.max(cdMap[`${x.strat}:${x.sym}`] ?? 0, x.pause ? pauseLeft(x.pause - PAIR.cdH.xs * 3_600_000, PAIR.cdH.xs, nowMs) : 0) || undefined;
      const cdHeld = cdMs ? `Cooldown aktif (sisa ${fmtCd(cdMs)})` : undefined;
      if (x.strat === 'xs') {
        // the running 15-minute candle so far: as the server read it, widened by the trades seen here; only the candle these levels were built for
        const seen = [x.bar, getLiveRange(x.sym)].filter((b) => b != null && b.t === view?.bar) as Array<{ hi: number; lo: number }>;
        const bar = view && seen.length ? { t: view.bar, hi: Math.max(...seen.map((b) => b.hi)), lo: Math.min(...seen.map((b) => b.lo)) } : null;
        const gapMs = cdMap.xs, now = xsLive(x, price, bar);
        const held = cdHeld ?? (gapMs ? `Ditahan: jeda 2 jam antar SELL (sisa ${fmtCd(gapMs)})` : xsHeld(m, x.fundOk, x.big ?? null, now.sd));
        return { ...x, ...now, bar, price, dist, cdMs, gapMs, held, conf: !held && x.fundOk === true };
      }
      if (x.strat === 'xb') {
        const held = cdHeld ?? xbHeld(m, x, price, x.fundOk);
        return { ...x, price, dist, cdMs, held, conf: !held && x.fundOk === true };
      }
      return { ...x, price, dist, cdMs };
    }).filter(radarShow).sort(compareRadar);
  }, [view, liveView, live, obTick, cdMap, nowMs]);   // eslint-disable-line react-hooks/exhaustive-deps
  return { view: liveView, err, items };
}
