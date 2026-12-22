'use client';
import { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { Seg, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import { useLiveKline } from './liveTicks';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Bitcoin chart only (Trade page → tap "Bitcoin"): Binance BTCUSDT candles, the forming candle streams live from the Binance WebSocket; a 30 s REST read stays as a fallback. */
const IV = [['1m', 'M1'], ['5m', 'M5'], ['15m', 'M15'], ['30m', 'M30'], ['1h', 'H1'], ['4h', 'H4'], ['1d', 'D1'], ['1w', 'W1']] as const;
type Iv = (typeof IV)[number][0];
const toCandle = (k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: k[5] != null ? Number(k[5]) : null } as Candle);
const get = (q: string) => Promise.any([
  fetch(`https://fapi.binance.com/fapi/v1/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())),
  fetch(`/api/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => j?.candles ?? Promise.reject()),
  fetch(`https://data-api.binance.vision/api/v3/klines?${q}`).then((r) => (r.ok ? r.json() : Promise.reject())),
]).then((rows) => (Array.isArray(rows) ? rows.map(toCandle) : null)).catch(() => null);

/* The bot's BTC filters as they would be if H1 closed at the live price: the same maths and the same moment as the Radar
 * (lib/server/radar.ts), so the two never contradict each other. The bot itself decides at the H1 close.
 * SQZ-A BUY needs price > EMA20 and 4h > 0%; P12S SELL needs price < EMA50 and 24h >= -3%. */
type Base = { e20: number; e50: number; ref4: number; ref24: number };
const gateOf = (b: Base, px: number) => {
  const e20 = (2 / 21) * px + (19 / 21) * b.e20, e50 = (2 / 51) * px + (49 / 51) * b.e50, r4 = px / b.ref4 - 1, r24 = px / b.ref24 - 1;
  return { up20: px > e20, dn50: px < e50, r4, r24, buy: px > e20 && r4 > 0, sell: px < e50 && r24 >= -0.03 };
};
const emaLast = (v: number[], n: number) => { const a = 2 / (n + 1); let e = v[0]; for (let i = 1; i < v.length; i++) e = a * v[i] + (1 - a) * e; return e; };
function useBtcBase() {
  const [g, setG] = useState<Base | null>(null);
  useEffect(() => {
    let off = false;
    const read = async () => {
      if (document.visibilityState !== 'visible') return;
      const rows = await Promise.any([
        fetch('https://fapi.binance.com/fapi/v1/klines?symbol=BTCUSDT&interval=1h&limit=260').then((r) => (r.ok ? r.json() : Promise.reject())),
        fetch('/api/klines?symbol=BTCUSDT&interval=1h&limit=260').then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => j?.candles ?? Promise.reject()),
      ]).catch(() => null);
      if (off || !Array.isArray(rows)) return;
      const now = Date.now(), cl = rows.filter((k: any[]) => Number(k[6]) < now).map((k: any[]) => Number(k[4]));
      if (cl.length < 60) return;
      setG({ e20: emaLast(cl, 20), e50: emaLast(cl, 50), ref4: cl[cl.length - 4], ref24: cl[cl.length - 24] });
    };
    read();
    const id = window.setInterval(read, 60_000);
    const vis = () => { if (document.visibilityState === 'visible') read(); };
    document.addEventListener('visibilitychange', vis);
    return () => { off = true; window.clearInterval(id); document.removeEventListener('visibilitychange', vis); };
  }, []);
  return g;
}
const pctS = (x: number) => `${x >= 0 ? '+' : ''}${(x * 100).toFixed(2)}%`;

export default function BtcChart({ tz }: { tz: string }) {
  const [iv, setIv] = useState<Iv>('1h');
  const base = useBtcBase();
  // candles with their timeframe: the chart stays mounted while another timeframe loads (keeps full screen and drawings)
  const [data, setData] = useState<{ iv: Iv; candles: Candle[] } | null>(null);
  const candles = data?.candles ?? null;
  const px = candles?.[candles.length - 1]?.close, gate = base && px ? gateOf(base, px) : null;   // newest candle = live price on every timeframe
  const [err, setErr] = useState(false);
  useEffect(() => {
    let off = false; setErr(false);
    get(`symbol=BTCUSDT&interval=${iv}&limit=1000`).then((c) => { if (off) return; if (c && c.length) setData({ iv, candles: c }); else setErr(true); });
    const id = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const fresh = await get(`symbol=BTCUSDT&interval=${iv}&limit=2`);
      if (off || !fresh) return;
      setData((cur) => { if (!cur || cur.iv !== iv) return cur; const m = new Map(cur.candles.map((c) => [c.time, c] as const)); for (const c of fresh) m.set(c.time, c); return { iv, candles: [...m.values()].sort((a, b) => a.time - b.time) }; });
    }, 30_000);
    return () => { off = true; window.clearInterval(id); };
  }, [iv]);
  useLiveKline('BTCUSDT', iv, (c) => setData((cur) => {
    if (!cur || cur.iv !== iv || !cur.candles.length) return cur;
    const L = cur.candles, last = L[L.length - 1];
    if (c.time === last.time) return { iv, candles: [...L.slice(0, -1), c] };
    if (c.time > last.time) return { iv, candles: [...L, c] };
    return cur;
  }));
  return (
    <div className="stack" style={{ gap: 10 }}>
      <Seg scroll label="Timeframe" options={IV} value={iv} onChange={(v) => setIv(v)} />
      <div className="chartbox trade-review-chart">
        {candles && data ? <CandleChart candles={candles} timezone={tz} fitKey={`btc-${data.iv}`} drawKey="BTCUSDT" initialBars={80} tf={{ options: IV, value: iv, onChange: setIv }} /> : err ? <div className="mute small" style={{ padding: 20 }}>Chart tidak bisa dimuat.</div> : <div style={{ padding: 20 }}><Spinner /></div>}
        {data && data.iv !== iv && !err ? <div className="cv-loading" aria-live="polite"><Spinner /></div> : null}
      </div>
      {gate ? <div className="btc-gate" aria-label="Filter BTC untuk bot, harga live">
        <div className="bg-cap">Izin arah bot menurut BTC, jika H1 tutup sekarang</div>
        <div className={`bg-row ${gate.buy ? 'on' : ''}`}><span className="hc-side op-badge b">B</span><span className="bg-t"><strong>SQZ-A {gate.buy ? 'boleh BUY' : 'BUY ditahan'}</strong><small>BTC {gate.up20 ? '>' : '<'} EMA20 · 4 jam {pctS(gate.r4)}</small></span><span className={gate.buy ? 'pos' : 'neg'}>{gate.buy ? '✓' : '✗'}</span></div>
        <div className={`bg-row ${gate.sell ? 'on' : ''}`}><span className="hc-side op-badge s">S</span><span className="bg-t"><strong>P12S {gate.sell ? 'boleh SELL' : 'SELL ditahan'}</strong><small>BTC {gate.dn50 ? '<' : '>'} EMA50 · 24 jam {pctS(gate.r24)}</small></span><span className={gate.sell ? 'pos' : 'neg'}>{gate.sell ? '✓' : '✗'}</span></div>
      </div> : null}
    </div>
  );
}
