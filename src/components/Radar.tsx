'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { SecHead, Seg, Sheet, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import type { ChartLevel } from './CandleChart';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Radar (29 Nov 2026, Trade page under "Posisi terbuka"): coins close to a bot signal, from /api/radar (bot rules on public
 * Binance data, levels rebuilt every H4 close, live price each minute). Tap a coin: chart with the signal's lines. Read only. */
interface Item { sym: string; strat: 'snr' | 'btc' | 'mb' | 'lst'; side: 'BUY' | 'SELL'; level: number; trigger: number; sl: number; tp: number; atr: number; note: string; at?: number; price: number | null; dist: number | null; status: string }
interface View { bar: number; builtAt: number; items: Item[]; btcUp: boolean; btcDrop: number | null; building?: boolean }
const NAME = { snr: 'ALT', btc: 'BIG', mb: 'MACD', lst: 'LISTING' } as const;
const TFS = [['15m', 'M15'], ['1h', 'H1'], ['4h', 'H4'], ['1d', 'D1']] as const;
type Iv = (typeof TFS)[number][0];
const toCandle = (k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: k[5] != null ? Number(k[5]) : null } as Candle);
const fetchK = (sym: string, iv: string, limit: number) => Promise.any([
  fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv}&limit=${limit}`).then((r) => (r.ok ? r.json() : Promise.reject())),
  fetch(`/api/klines?symbol=${sym}&interval=${iv}&startTime=${Date.now() - limit * ({ '15m': 9e5, '1h': 36e5, '4h': 144e5, '1d': 864e5 } as Record<string, number>)[iv]}&endTime=${Date.now()}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => j?.candles ?? Promise.reject()),
]).then((rows) => (Array.isArray(rows) ? rows.map(toCandle) : null)).catch(() => null);

const coin = (s: string) => s.replace(/USDT$/, '');
/** how close a coin is to its signal, 0..1 (1 = the level is already passed, waiting for the candle close) */
const closeness = (it: Item) => {
  if (it.strat === 'lst') return it.at ? Math.min(1, Math.max(0, 1 - (it.at - Date.now()) / (24 * 36e5))) : 0;   // share of the 24 h wait gone
  if (it.strat === 'mb') return 0.5;                                    // first of the two MACD valleys is there
  return it.dist == null ? 0 : Math.min(1, Math.max(0, 1 - it.dist));   // 1 ATR away = empty ring, at the level = full
};
const passed = (it: Item) => (it.strat === 'snr' || it.strat === 'btc') && it.dist != null && it.dist <= 0;
const sayClose = (it: Item) => (passed(it) ? 'sudah lolos level, tunggu candle tutup' : it.strat === 'mb' ? 'lembah MACD 1 dari 2' : it.strat === 'lst' ? 'menunggu 24 jam setelah listing' : `${Math.round(closeness(it) * 100)}% menuju level`);
/** filled share of the line: ¼ / ½ / ¾ as the price comes closer, full (green) when the level is already passed */
const fill = (it: Item): number => {
  if (passed(it)) return 1;
  if (it.strat === 'lst') { const left = (it.at ?? 0) - Date.now(); return left <= 0 ? 1 : left <= 6 * 36e5 ? 0.75 : left <= 12 * 36e5 ? 0.5 : 0.25; }
  if (it.strat === 'mb') return 0.5;                                   // first of the two MACD valleys is there
  const d = it.dist ?? 1;
  return d <= 0.33 ? 0.75 : d <= 0.66 ? 0.5 : 0.25;
};
/** a short line (owner's design, 29 Nov 2026): red under half, yellow from half, full bright green = level broken */
function Gauge({ it }: { it: Item }) {
  const f = fill(it), done = f >= 1;
  const tone = done ? 'go' : f >= 0.5 ? 'near' : 'far';   // red under half, yellow from half, green = break
  return <span className={`rd-line ${tone}`} role="img" aria-label={sayClose(it)} title={sayClose(it)}><i style={{ width: `${f * 100}%` }} /></span>;
}

function RadarChart({ it, tz }: { it: Item; tz: string }) {
  const [iv, setIv] = useState<Iv>(it.strat === 'lst' ? '1h' : '4h');
  const [data, setData] = useState<{ iv: Iv; candles: Candle[] } | null>(null);
  const [err, setErr] = useState(false);
  // the chart is built after the sheet has slid up (building it during the slide made the animation stutter on iPhone)
  const [ready, setReady] = useState(false);
  useEffect(() => { const t = window.setTimeout(() => setReady(true), 300); return () => window.clearTimeout(t); }, []);
  useEffect(() => {
    let off = false; setErr(false);
    fetchK(it.sym, iv, 1500)   /* long history: EMA 200 settles like the bot's (1000 H4) */.then((c) => { if (off) return; if (c && c.length) setData({ iv, candles: c }); else setErr(true); });
    const id = window.setInterval(async () => {
      if (document.visibilityState !== 'visible') return;
      const fresh = await fetchK(it.sym, iv, 2); if (off || !fresh) return;
      setData((cur) => { if (!cur || cur.iv !== iv) return cur; const m = new Map(cur.candles.map((c) => [c.time, c] as const)); for (const c of fresh) m.set(c.time, c); return { iv, candles: [...m.values()].sort((a, b) => a.time - b.time) }; });
    }, 8000);
    return () => { off = true; window.clearInterval(id); };
  }, [it.sym, iv]);
  // lines only, no words: the price label on the right axis carries the colour (grey = level / entry, red = SL, green = TP)
  const levels = useMemo<ChartLevel[]>(() => {
    const L: ChartLevel[] = [];
    if (it.strat === 'snr') L.push({ price: it.level, title: '', color: '#5f6873', width: 1 });
    if (it.strat === 'btc') { L.push({ price: it.level, title: '', color: '#87909c', dashed: true, width: 1 }); L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 }); }
    if (it.strat === 'mb') { L.push({ price: it.level, title: '', color: '#87909c', dashed: true, width: 1 }); L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 }); }
    if (it.strat === 'lst') L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 });
    L.push({ price: it.sl, title: '', color: '#cf6674', width: 1 }, { price: it.tp, title: '', color: '#389b78', width: 1 });
    return L;
  }, [it]);
  return <div className="stack" style={{ gap: 10 }}>
    <Seg scroll label="Timeframe" options={TFS} value={iv} onChange={(v) => setIv(v)} />
    <div className="chartbox trade-review-chart rd-chart">
      {data && ready ? <CandleChart candles={data.candles} timezone={tz} fitKey={`radar-${it.sym}-${data.iv}`} drawKey={it.sym} initialBars={90} levels={levels} tf={{ options: TFS, value: iv, onChange: setIv }} />
        : err ? <div className="empty">Chart tidak bisa dimuat.</div> : <div className="empty">{ready ? <Spinner /> : null}</div>}
      {data && ready && data.iv !== iv && !err ? <div className="cv-loading"><Spinner /></div> : null}
    </div>
  </div>;
}

export default function Radar({ tz }: { tz: string }) {
  useEffect(() => { import('./CandleChart').catch(() => undefined); }, []);   // chart code ready before the first tap
  const [v, setV] = useState<View | null>(null);
  const [err, setErr] = useState(false);
  const [open, setOpen] = useState<Item | null>(null);
  useEffect(() => {
    let off = false;
    let timer = 0;
    // every minute; every 10 s while the server is (re)building the levels after an H4 close
    const load = async () => {
      let next = 60_000;
      if (document.visibilityState === 'visible') {
        try {
          const r = await fetch('/api/radar', { signal: AbortSignal.timeout(20_000) }); const j = await r.json(); if (off) return;
          if (j?.ok) { setV(j.data); setErr(false); if (j.data?.building) next = 10_000; } else { setErr(true); next = 20_000; }
        } catch { if (off) return; setErr(true); next = 20_000; }
      }
      if (!off) timer = window.setTimeout(load, next);
    };
    load();
    return () => { off = true; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  return <section className="group">
    <SecHead title={<span className="rd-eye" role="img" aria-label="Radar"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3.2" /><circle cx="13.2" cy="10.8" r="0.9" fill="currentColor" stroke="none" /></svg></span>} />
    {!v ? (err ? <p className="small mute">Radar belum bisa dimuat, dicoba lagi otomatis.</p> : <div style={{ padding: 12 }}><Spinner /></div>)
      : !v.items.length ? <p className="small mute">{v.building && !v.builtAt ? 'Radar sedang menghitung semua koin (± 1 menit)…' : `Belum ada koin yang dekat sinyal${v.builtAt ? ` · level dicek ${new Date(v.builtAt).toLocaleTimeString('id-ID', { timeZone: tz, hour: '2-digit', minute: '2-digit' })}` : ''}.`}</p>
      : <div className="hcards">
        {[...v.items].sort((a, b) => fill(b) - fill(a) || (a.dist ?? 9) - (b.dist ?? 9) || (a.at ?? 0) - (b.at ?? 0)).map((it) => (
          <button key={`${it.strat}-${it.sym}`} className="hcard opencard" onClick={() => setOpen(it)}>
            <span className={`hc-side op-badge ${it.side === 'BUY' ? 'b' : 's'}`}>{it.side === 'BUY' ? 'B' : 'S'}</span>
            <span className="op-left"><strong className="hc-name">{coin(it.sym)}</strong><span className="op-strat">{NAME[it.strat]}{it.strat === 'snr' && v.btcDrop != null && v.btcDrop < -0.04 ? ' · ditahan' : ''}</span></span>
            <span className="op-pnl"><Gauge it={it} /></span>
          </button>
        ))}
      </div>}
    {/* the sheet lives outside the card (portal): a chart inside the card switched the card's :has() styles on and off -> a laggy flash on close */}
    {open ? createPortal(<Sheet title={`${coin(open.sym)} · ${NAME[open.strat]} ${open.side === 'BUY' ? 'Buy' : 'Sell'}`} onClose={() => setOpen(null)}><div className="dt-sheet"><RadarChart it={open} tz={tz} /></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
  </section>;
}
