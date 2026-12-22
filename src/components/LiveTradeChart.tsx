'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { Quiet, Seg, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import type { ChartLevel } from './CandleChart';
import type { JournalTrade } from '@/lib/core/journal';
import { useLiveKline } from './liveTicks';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Chart of a live Binance trade (Trade → Riwayat detail), like the backtest trade review (9 Nov 2026).
 * Candles are read in the browser from Binance's public market data (futures, with the spot data mirror as fallback). */
const TF: Record<string, number> = { '1m': 60_000, '5m': 300_000, '15m': 900_000, '30m': 1_800_000, '1h': 3_600_000, '4h': 14_400_000, '1d': 86_400_000, '1w': 604_800_000 };
const TFS = [['1m', 'M1'], ['5m', 'M5'], ['15m', 'M15'], ['30m', 'M30'], ['1h', 'H1'], ['4h', 'H4'], ['1d', 'D1'], ['1w', 'W1']] as const;
const auto = (ms: number) => (ms < 6 * 3_600_000 ? '5m' : ms < 2 * 86_400_000 ? '15m' : ms < 7 * 86_400_000 ? '1h' : '4h');

export default function LiveTradeChart({ symbol, t, tz }: { symbol: string; t: JournalTrade; tz: string }) {
  // candles with the timeframe they belong to: the chart stays mounted while another timeframe loads (keeps full screen and drawings)
  const [data, setData] = useState<{ iv: string; candles: Candle[] } | null>(null);   // newest candles refresh while the trade is open
  const candles = data?.candles ?? null;
  const [err, setErr] = useState(false);
  const [iv, setIv] = useState(() => auto((t.closedAt ?? Date.now()) - t.openedAt));
  useEffect(() => {
    let off = false;
    setErr(false);
    const end = t.closedAt ?? Date.now();
    const ms = TF[iv];
    // a long history: up to ~1200 candles before the entry and 300 after the exit (D1 = several years), loaded in pages of 1000
    const from = t.openedAt - 1200 * ms, to = Math.min(Date.now(), end + 300 * ms);
    const pages: Array<[number, number]> = [];
    for (let s0 = from; s0 < to; s0 += 1000 * ms) pages.push([s0, Math.min(to, s0 + 1000 * ms - 1)]);
    const qOf = (a: number, b: number) => `symbol=${encodeURIComponent(symbol)}&interval=${iv}&startTime=${a}&endTime=${b}&limit=1000`;
    const toCandle = (k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: k[5] != null ? Number(k[5]) : null } as Candle);
    // every page: the website proxy and Binance directly race each other (first good answer wins); all pages load in parallel
    const tryUrl = async (u: string, proxy: boolean) => {
      const r = await fetch(u);
      if (!r.ok) throw new Error(String(r.status));
      const j = await r.json();
      const rows = proxy ? j?.candles : j;
      if (!Array.isArray(rows)) throw new Error('bad');
      return rows as any[];
    };
    const getPage = (a: number, b: number) => Promise.any([
      tryUrl(`/api/klines?${qOf(a, b)}`, true),
      tryUrl(`https://fapi.binance.com/fapi/v1/klines?${qOf(a, b)}`, false),
      tryUrl(`https://data-api.binance.vision/api/v3/klines?${qOf(a, b)}`, false),
    ]).catch(() => null);
    (async () => {
      const res = await Promise.all(pages.map(([a, b]) => getPage(a, b)));
      if (off) return;
      const all: Candle[] = [];
      for (const rows of res) if (rows) for (const k of rows) all.push(toCandle(k));
      const seen = new Set<number>(), out = all.filter((c) => (seen.has(c.time) ? false : (seen.add(c.time), true))).sort((x, y) => x.time - y.time);
      if (out.length) {
        setData({ iv, candles: out });
      } else {
        setErr(true);
      }
    })();
    return () => { off = true; };
  }, [symbol, t.openedAt, t.closedAt, iv]);
  const isOpen = t.result === 'open' && !t.closedAt;
  // open trade: real-time WebSocket candle updates (every Binance push, about 250 ms) identical to Radar, plus 30 s REST fallback
  useLiveKline(symbol, iv, (c) => setData((cur) => {
    if (!cur || cur.iv !== iv || !cur.candles.length) return cur;
    const L = cur.candles, last = L[L.length - 1];
    if (c.time === last.time) return { iv, candles: [...L.slice(0, -1), c] };
    if (c.time > last.time) return { iv, candles: [...L, c] };
    return cur;
  }), isOpen);
  useEffect(() => {
    if (!isOpen) return;
    let off = false;
    const tick = async () => {
      if (off || document.visibilityState !== 'visible') return;
      const now = Date.now(), q = `symbol=${encodeURIComponent(symbol)}&interval=${iv}&startTime=${now - 3 * TF[iv]}&endTime=${now}&limit=3`;
      const rows = await Promise.any([
        fetch(`https://fapi.binance.com/fapi/v1/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())),
        fetch(`/api/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => j?.candles ?? Promise.reject()),
      ]).catch(() => null);
      if (off || !Array.isArray(rows) || !rows.length) return;
      const fresh = rows.map((k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: k[5] != null ? Number(k[5]) : null } as Candle));
      setData((cur) => {
        if (!cur || cur.iv !== iv || !cur.candles.length) return cur;
        const m = new Map(cur.candles.map((c) => [c.time, c] as const));
        for (const c of fresh) m.set(c.time, c);
        return { iv, candles: [...m.values()].sort((a, b) => a.time - b.time) };
      });
    };
    const id = window.setInterval(tick, 30_000);
    return () => { off = true; window.clearInterval(id); };
  }, [symbol, iv, isOpen]);
  // open position: full-width Entry / SL / TP price lines with right-axis labels (same colour language as Radar)
  const levels = useMemo<ChartLevel[] | undefined>(() => {
    if (!isOpen) return undefined;
    return [
      { price: t.entry, title: '', color: '#5f6873', width: 1 },
      { price: t.sl, title: '', color: '#cf6674', width: 1 },
      { price: t.tp, title: '', color: '#389b78', width: 1 },
    ];
  }, [isOpen, t.entry, t.sl, t.tp]);
  // open trade: where the price sits between SL (−1R) and TP, from the newest (live) candle
  const prog = (() => {
    const last = candles?.[candles.length - 1]?.close, dir = t.side === 'BUY' ? 1 : -1, risk = Math.abs(t.entry - t.sl);
    if (!isOpen || last == null || !(risk > 0) || !Number.isFinite(t.tp)) return null;
    const r = ((last - t.entry) * dir) / risk, rTp = Math.abs(t.tp - t.entry) / risk, span = 1 + rTp;
    const pos = (x: number) => Math.min(100, Math.max(0, ((x + 1) / span) * 100));
    return { r, rTp, at: pos(r), entry: pos(0) };
  })();
  // $ per 1.0 of price: a closed trade's own result (fees inside), else its size
  const unit = (() => {
    if (!(t.lot > 0)) return null;
    const own = t.exit != null && t.pnl != null ? Number(t.pnl) / ((t.exit - t.entry) * (t.side === 'BUY' ? 1 : -1)) : NaN;
    return own > t.lot * 0.5 && own < t.lot * 2 ? own : t.lot;
  })();
  return (
    <div className="stack" style={{ gap: 10 }}>
    {prog ? <div className="pos-prog" role="img" aria-label={`Posisi ${prog.r >= 0 ? '+' : ''}${prog.r.toFixed(2)}R antara SL dan TP`}>
      <div className="pp-bar" style={{ ['--e' as string]: `${prog.entry}%` }}><i className="pp-entry" style={{ left: `${prog.entry}%` }} /><i className={`pp-now ${prog.r >= 0 ? 'pos' : 'neg'}`} style={{ left: `${prog.at}%` }} /></div>
      <div className="pp-lab"><span>SL −1R</span><strong className={prog.r >= 0 ? 'pos' : 'neg'}>{prog.r >= 0 ? '+' : ''}{prog.r.toFixed(2)}R</strong><span>TP +{prog.rTp.toFixed(1)}R</span></div>
    </div> : null}
    <Seg scroll label="Timeframe" options={TFS} value={iv} onChange={(v) => setIv(v)} />
    <div className="chartbox trade-review-chart">
      {candles && data ? <CandleChart candles={candles} timezone={tz} fitKey={`${t.id}-${data.iv}`} drawKey={symbol} unit={unit} levels={levels} tf={{ options: TFS, value: iv, onChange: setIv }} position={{ side: t.side === 'BUY' ? 'long' : 'short', entry: t.openedAt, exit: t.closedAt ?? null, entryPrice: t.entry, stopLoss: t.sl, takeProfit: t.tp, exitPrice: t.exit ?? null } as any} />
        : err ? <div className="empty"><Quiet center icon="error" title="Chart gagal dimuat" /></div> : <div className="empty"><Spinner /></div>}
      {data && data.iv !== iv && !err ? <div className="cv-loading" aria-live="polite"><Spinner /></div> : null}
    </div>
    </div>
  );
}
