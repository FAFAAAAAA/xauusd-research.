'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { Quiet, SecHead, Seg, Sheet, Spinner } from './Status';
import { call, usePeek } from './client';
import type { JournalTrade } from '@/lib/core/journal';
import type { Candle } from '@/lib/core/types';
import type { ChartLevel } from './CandleChart';
import type { ChartBox } from './ChartBoxes';
import { type RadarItemView, type RadarView } from './radarStore';
import { useRadarItems } from './radarLive';
import { PAIR, SL_NEED, pctId, radarDist, radarGauge, ratioId, slId, sqzRoom, xsLive } from '@/lib/core/radar-gauge';
import { useLiveCoinFlow, useLiveKline } from './liveTicks';
import RadarGuide from './RadarGuide';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Radar (bot 2026.12.26.1): coins close to a P12S Direct SELL or SQZ-A BUY signal (bot rules on public Binance data, levels rebuilt
 * every 15 minutes, live price each second). Both enter at Market on the close, no retest. The market filters live in Info radar;
 * the coin sheet lists every entry gate of its strategy (funding, BTC, volume) with live numbers. 'l8' / 'ob' and the stages 'wait_green' / 'rtx' are retired and
 * only render if an old cached list still holds them. Read only. */
type Item = RadarItemView;
const NAME = { xs: 'P12S', xb: 'SQZ-A', l8: 'L8', ob: 'OB' } as const;
const TFS = [['15m', 'M15'], ['1h', 'H1'], ['4h', 'H4'], ['8h', 'H8'], ['1d', 'D1']] as const;
type Iv = (typeof TFS)[number][0];
const toCandle = (k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: k[5] != null ? Number(k[5]) : null } as Candle);
const fetchK = (sym: string, iv: string, limit: number) => Promise.any([
  fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv}&limit=${limit}`).then((r) => (r.ok ? r.json() : Promise.reject())),
  fetch(`/api/klines?symbol=${sym}&interval=${iv}&startTime=${Date.now() - limit * ({ '15m': 9e5, '1h': 36e5, '4h': 144e5, '8h': 288e5, '1d': 864e5 } as Record<string, number>)[iv]}&endTime=${Date.now()}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => j?.candles ?? Promise.reject()),
]).then((rows) => (Array.isArray(rows) ? rows.map(toCandle) : null)).catch(() => null);

const coin = (s: string) => s.replace(/USDT$/, '');
const fmtCd = (ms: number) => {
  const m = Math.max(1, Math.ceil(ms / 60_000));
  return m >= 60 ? `${Math.floor(m / 60)}j ${m % 60}m` : `${m}m`;
};
/** a short line (owner's design): red = far or held by funding, yellow = close, full green = level broken, entry on the candle close */
function Gauge({ it }: { it: Item }) {
  const g = radarGauge(it);
  return <span className={`rd-line ${g.tone}`} role="img" aria-label={g.label} title={g.label}><i style={{ transform: `scaleX(${g.fill})` }} /></span>;
}

function RadarChart({ it, live, view, tz, cdMs }: { it: Item; live: Item; view: RadarView | null; tz: string; cdMs?: number }) {
  const [iv, setIv] = useState<Iv>(it.strat === 'l8' ? '15m' : '1h');
  const [data, setData] = useState<{ iv: Iv; candles: Candle[] } | null>(null);
  const [err, setErr] = useState(false);
  const [showGates, setShowGates] = useState(false);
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
    }, 30_000);   // fallback only: the live stream below moves the chart each tick
    return () => { off = true; window.clearInterval(id); };
  }, [it.sym, iv]);
  useLiveKline(it.sym, iv, (c) => setData((cur) => {
    if (!cur || cur.iv !== iv || !cur.candles.length) return cur;
    const L = cur.candles, last = L[L.length - 1];
    if (c.time === last.time) return { iv, candles: [...L.slice(0, -1), c] };
    if (c.time > last.time) return { iv, candles: [...L, c] };
    return cur;
  }));
  // lines only, no words: the price label on the right axis carries the colour (grey = level / entry, red = SL, green = TP)
  const levels = useMemo<ChartLevel[]>(() => {
    const L: ChartLevel[] = [];
    if (it.strat === 'xs') {
      if (it.stage === 'rtx' && it.trigger !== it.level) {
        L.push({ price: it.level, title: '', color: '#87909c', width: 1 });
        L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 });
      } else {
        L.push({ price: it.level, title: '', color: '#5f6873', width: 1 });
      }
    }
    if (it.strat === 'xb') {
      L.push({ price: it.level, title: '', color: '#5f6873', width: 1 });
      if (it.trigger !== it.level) L.push({ price: it.trigger, title: '', color: '#87909c', width: 1 });
    }
    if (it.strat === 'l8') L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 });
    if (it.strat === 'ob') L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 });   // the limit (zone middle); the zone is a box

    L.push({ price: it.sl, title: '', color: '#cf6674', width: 1 }, { price: it.tp, title: '', color: '#389b78', width: 1 });
    return L;
  }, [it]);
  // OB box = the whole OB candle, wick to wick (display only: the bot trades the body zone); the candle comes from useRadarItems
  const boxes = useMemo<ChartBox[]>(() => {
    if (it.strat !== 'ob' || !it.zt || !it.zb) return [];
    const color = '#e0b400';   // yellow, no outline (owner, 12 Dec 2026)
    return [{ from: it.zts ?? (it.at ?? 0) - 36e5, hi: it.zh ?? it.zt, lo: it.zl ?? it.zb, color, label: `OB ${it.side}` }];
  }, [it]);
  const rows = coinChecks(live, view, cdMs);
  const ok = rows ? rows.filter((r) => r.st === 'pass').length : 0;
  const n = rows ? rows.length : 0;
  const tone: Gate = rows ? (rows.some((r) => r.st === 'hold') ? 'hold' : ok === n ? 'pass' : 'wait') : 'wait';
  return <div className="stack" style={{ gap: 10 }}>
    <div className="rd-tf-bar">
      <Seg scroll label="Timeframe" options={TFS} value={iv} onChange={(v) => setIv(v)} />
      {rows ? (
        <button
          type="button"
          className={`rd-chk-btn ${tone}${showGates ? ' on' : ''}`}
          aria-expanded={showGates}
          aria-label={`Syarat ${NAME[live.strat]}: ${ok} dari ${n} terpenuhi`}
          title={`Syarat ${NAME[live.strat]} (${ok}/${n})`}
          onClick={() => setShowGates((s) => !s)}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true">
            <line x1="4" y1="7" x2="20" y2="7" />
            <circle cx="9" cy="7" r="2.2" className="knob" />
            <line x1="4" y1="12" x2="20" y2="12" />
            <circle cx="15" cy="12" r="2.2" className="knob" />
            <line x1="4" y1="17" x2="20" y2="17" />
            <circle cx="10" cy="17" r="2.2" className="knob" />
          </svg>
          {tone === 'pass' || tone === 'hold' ? <i className={`rd-chk-dot ${tone}`} aria-hidden="true" /> : null}
        </button>
      ) : null}
    </div>
    {showGates && rows ? (
      <div className="rd-gates-panel">
        <div className="rd-gates-top">
          <span>Syarat {NAME[live.strat]}</span>
          <strong className={tone}>{ok}/{n}</strong>
        </div>
        <span className={`rd-gates-bar ${tone}`} aria-hidden="true"><i style={{ transform: `scaleX(${ok / n})` }} /></span>
        <ul className="rd-gates-list">{rows.map((c) => <GateRow key={c.k} c={c} />)}</ul>
      </div>
    ) : null}
    <div className="chartbox trade-review-chart rd-chart">
      {data && ready ? <CandleChart candles={data.candles} timezone={tz} fitKey={`radar-${it.sym}-${data.iv}`} drawKey={it.sym} initialBars={90} levels={levels} boxes={boxes} tf={{ options: TFS, value: iv, onChange: setIv }} />
        : err ? <div className="empty"><Quiet center icon="error" title="Chart gagal dimuat" /></div> : <div className="empty">{ready ? <Spinner /> : null}</div>}
      {data && ready && data.iv !== iv && !err ? <div className="cv-loading"><Spinner /></div> : null}
    </div>
  </div>;
}

const dec = (x: number) => x.toFixed(2).replace('.', ',').replace('-', '−');
const sgn = (x: number, dp: number) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${Math.abs(x).toFixed(dp).replace('.', ',')}`;
/** BTC return (fraction) as percent, 2 decimals (so −2,96% never reads as −3,0%) */
const ret = (x: number | null | undefined) => (x == null ? '–' : `${sgn(x * 100, 2)}%`);
/** funding rate (fraction per 8 h, as Binance gives it) as percent, 4 decimals */
const fund = (x: number | null | undefined) => (x == null ? '–' : `${sgn(x * 100, 4)}%`);
/** taker-buy share: a fraction from the server; a value above 1 is already a percent */
const share = (x: number) => (x > 1 ? x / 100 : x);
const atrs = (d: number) => `${d.toFixed(2).replace('.', ',')} ATR`;
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/* one status vocabulary for the coin sheet and Info radar:
 * pass = met · wait = price / candle / volume not there yet (normal) · hold = funding or BTC regime blocks the entry · unknown = no data */
type Gate = 'pass' | 'wait' | 'hold' | 'unknown';
const GATE_SR: Record<Gate, string> = { pass: 'terpenuhi', wait: 'belum', hold: 'menahan entry', unknown: 'data belum ada' };
interface Check { k: string; sub: string; val: string; st: Gate; meter?: number }
const gate = (x: number | null | undefined, ok: (x: number) => boolean, miss: Gate = 'hold'): Gate => (x == null ? 'unknown' : ok(x) ? 'pass' : miss);

function GateIcon({ st }: { st: Gate }) {
  return <svg className={`rd-gi ${st}`} viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
    {st === 'pass' ? <><circle cx="8" cy="8" r="8" className="f" /><path d="M4.7 8.2l2.2 2.2 4.4-4.6" className="k" /></>
      : st === 'hold' ? <><circle cx="8" cy="8" r="8" className="f" /><path d="M8 4.3v4.6" className="k" /><circle cx="8" cy="11.5" r="1.1" className="d" /></>
      : st === 'wait' ? <circle cx="8" cy="8" r="7" className="r" />
      : <><circle cx="8" cy="8" r="7" className="r dash" /><path d="M5.6 8h4.8" className="k" /></>}
  </svg>;
}

/** a hairline row: icon · label + threshold · live value (+ a 40px meter whose tick, in the middle, is the threshold) */
function GateRow({ c }: { c: Check }) {
  return <li className={`rd-gate ${c.st}`}>
    <GateIcon st={c.st} />
    <span className="rd-gate-k"><strong>{c.k}</strong><small>{c.sub}</small></span>
    <span className="rd-gate-v">
      <b>{c.val}</b><span className="sr-only">, {GATE_SR[c.st]}</span>
      {c.meter != null ? <span className="rd-gate-m" aria-hidden="true"><i style={{ transform: `scaleX(${clamp01(c.meter)})` }} /></span> : null}
    </span>
  </li>;
}

/** every real entry gate of the coin's strategy, with the live numbers from the radar (bot 2026.12.26.1) */
function coinChecks(it: Item, v: RadarView | null, cdMs?: number): Check[] | null {
  const d = it.dist;
  const brk = (k: string, sub: string): Check => ({ k, sub, val: d == null ? '–' : d < 0 ? 'Tembus' : atrs(d), st: d == null ? 'unknown' : d < 0 ? 'pass' : 'wait' });
  const cdRow = cdMs && cdMs > 0 ? [{ k: 'Cooldown koin', sub: `jeda ${PAIR.cdH[it.strat] ?? 4} jam`, val: `Sisa ${fmtCd(cdMs)}`, st: 'hold' as Gate }] : [];
  if (it.strat === 'xs') {
    const cf = v?.confirm ?? null, top = cf?.top ?? null, r24 = v?.btcDrop ?? null, d50 = v?.btcDistEma50 ?? null;
    const ba = it.bodyAtr ?? null, br = it.br2h ?? null, sd = it.sd ?? null, read = ba != null && br != null;
    const wicks = read && ba >= PAIR.body2h && br < PAIR.br2h;      // the fall is large enough, but too much of it came back
    const gapRow = it.gapMs && it.gapMs > 0 ? [{ k: 'Jeda antar SELL', sub: '2 jam setelah SELL terakhir', val: `Sisa ${fmtCd(it.gapMs)}`, st: 'hold' as Gate }] : [];
    return [
      brk('Harga tembus low 24 jam', 'tutup 15 menit di bawah level'),
      { k: 'Turun dalam 2 jam', sub: 'perlu ≥ 0,9 ATR · body ≥ 45%', val: !read ? '–' : wicks ? `body ${Math.floor(br * 100)}%` : `${ba < 0 ? '0,00' : ratioId(ba)} ATR`,
        st: !read ? 'unknown' : ba >= PAIR.body2h && !wicks ? 'pass' : 'wait', meter: !read ? undefined : wicks ? br / (2 * PAIR.br2h) : ba / (2 * PAIR.body2h) },
      { k: 'Funding settled', sub: 'perlu ≥ 0', val: fund(it.fundSet), st: gate(it.fundSet, (x) => x >= 0) },
      { k: 'Funding berjalan', sub: 'perlu ≥ 0', val: fund(it.fundCur), st: gate(it.fundCur, (x) => x >= 0) },
      { k: 'BTC vs EMA50', sub: 'perlu < EMA50', val: ret(d50), st: gate(d50, (x) => x < 0) },
      { k: 'BTC 24 jam', sub: 'perlu ≥ −5%', val: ret(r24), st: gate(r24, (x) => x >= PAIR.btc24) },
      calmRow(v, 'perlu ≥ 4,5%'),
      { k: 'Top trader L/S', sub: cf && !cf.on ? 'saklar mati' : 'perlu ≥ 1,15', val: top == null ? '–' : dec(top),
        st: !cf ? 'unknown' : !cf.on ? 'pass' : gate(top, (x) => x >= PAIR.top) },
      { k: 'Trader besar di koin ini', sub: 'long dibanding short, perlu ≥ 2,5', val: it.big == null ? '–' : ratioId(it.big), st: gate(it.big, (x) => x >= PAIR.big) },
      { k: 'Jarak SL', sub: SL_NEED, val: sd == null ? '–' : slId(sd), st: gate(sd, (x) => x >= PAIR.slMin && x <= PAIR.slMax) },
      ...gapRow, ...cdRow,
    ];
  }
  if (it.strat === 'xb') {
    const d20 = v?.btcDistEma20 ?? null, room = sqzRoom(it, it.price), vs = it.vs1 ?? null, tb = it.tbr1 == null ? null : share(it.tbr1), br = it.br1 ?? null;
    return [
      brk('Harga tembus high 6j', 'tutup 15 menit di atas level'),
      { k: 'Body 60 menit', sub: 'perlu hijau ≥ 45%', val: br == null ? '–' : `${Math.floor(br * 100 + 1e-6)}%`,
        st: gate(br, (x) => x >= PAIR.body1, 'wait'), meter: br == null ? undefined : br / (2 * PAIR.body1) },
      { k: 'Funding settled', sub: 'perlu ≤ 0', val: fund(it.fundSet), st: gate(it.fundSet, (x) => x <= 0) },
      { k: 'Funding berjalan', sub: 'perlu ≤ 0', val: fund(it.fundCur), st: gate(it.fundCur, (x) => x <= 0) },
      { k: 'Volume 60 menit (vs 7 hari)', sub: 'perlu ≥ 2×', val: vs == null ? '–' : `${ratioId(vs)}×`,
        st: gate(vs, (x) => x >= PAIR.vol, 'wait'), meter: vs == null ? undefined : vs / (2 * PAIR.vol) },
      { k: 'Pembeli agresif', sub: 'perlu ≥ 53%', val: tb == null ? '–' : `${(Math.floor(tb * 1000 + 1e-6) / 10).toFixed(1).replace('.', ',')}%`,
        st: gate(tb, (x) => x >= PAIR.taker, 'wait'), meter: tb == null ? undefined : (tb - 0.4) / 0.26 },
      { k: 'Dekat puncak 20 hari', sub: it.ls == null ? 'perlu ≤ 2% di bawahnya' : `atau rasio akun ≤ 0,6 (kini ${dec(it.ls)})`, val: room.d20 == null ? 'koin baru' : pctId(room.d20, 1), st: room.ok ? 'pass' : 'hold' },
      { k: 'BTC vs EMA20', sub: 'perlu > EMA20', val: ret(d20), st: gate(d20, (x) => x > 0) },
      hotRow(v, 'perlu < +7%'),
      wildRow(v, 'perlu < 8%'),
      ...cdRow,
    ];
  }
  return null;
}

const calmRow = (v: RadarView | null, sub: string): Check => { const x = v?.market?.spread ?? null; return { k: 'Jarak antar koin 72 jam', sub, val: x == null ? '–' : `${(x * 100).toFixed(1).replace('.', ',')}%`, st: gate(x, (y) => y >= PAIR.calm) }; };
const wildRow = (v: RadarView | null, sub: string): Check => { const c = calmRow(v, sub); return { ...c, st: gate(v?.market?.spread, (y) => y < PAIR.wild) }; };
const hotRow = (v: RadarView | null, sub: string): Check => { const x = v?.market?.median ?? null; return { k: 'Median pasar 72 jam', sub, val: x == null ? '–' : pctId(x, 1), st: gate(x, (y) => y < PAIR.hot) }; };

/** Live market rows inside Info radar: the same icons and rows as the coin checklist */
function RegimeList({ v }: { v: RadarView }) {
  const r24 = v.btcDrop, d50 = v.btcDistEma50 ?? null, d20 = v.btcDistEma20 ?? null, cf = v.confirm, top = cf?.top ?? null;
  if (r24 == null && d50 == null && d20 == null && top == null) return null;
  const rows: Check[] = [
    { k: 'BTC vs EMA50', sub: 'P12S · perlu < EMA50', val: ret(d50), st: gate(d50, (x) => x < 0) },
    { k: 'BTC 24 jam', sub: 'P12S · perlu ≥ −5%', val: ret(r24), st: gate(r24, (x) => x >= PAIR.btc24) },
    calmRow(v, 'P12S · perlu ≥ 4,5%'),
    { k: 'Top trader L/S', sub: cf && !cf.on ? 'P12S · saklar mati' : 'P12S · perlu ≥ 1,15', val: top == null ? '–' : dec(top),
      st: !cf ? 'unknown' : !cf.on ? 'pass' : gate(top, (x) => x >= PAIR.top) },
    { k: 'BTC vs EMA20', sub: 'SQZ-A · perlu > EMA20', val: ret(d20), st: gate(d20, (x) => x > 0) },
    hotRow(v, 'SQZ-A · perlu < +7%'),
    wildRow(v, 'SQZ-A · perlu < 8%'),
  ];
  return <ul className="rd-gates-list" aria-label="Filter pasar saat ini">{rows.map((c) => <GateRow key={c.k + c.sub} c={c} />)}</ul>;
}

/** live status at the top of Info radar */
function RadarStatus({ v, checkedAt }: { v: RadarView; checkedAt?: string }) {
  return <section className="si-card rd-live" aria-label="Status live">
    <div className="rd-live-head"><h3>Status live</h3><span>{checkedAt ? `radar ${checkedAt}` : 'tiap menit'}</span></div>
    <RegimeList v={v} />
  </section>;
}

export default function Radar({ tz }: { tz: string }) {
  useEffect(() => { import('./CandleChart').catch(() => undefined); }, []);   // chart code ready before the first tap
  const [j, setJ] = usePeek<{ trades?: JournalTrade[] }>('/api/journal');
  useEffect(() => {
    let off = false;
    const load = () => call<{ trades?: JournalTrade[] }>('/api/journal').then((d) => { if (!off) setJ(d); }).catch(() => {});
    if (!j) load();
    const id = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 10_000);
    return () => { off = true; window.clearInterval(id); };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // the exact same live list, cooldown, held flags, bodyAtr/br2h and sort order as Kantor (OfficeDock)
  const { view: v, err, items } = useRadarItems(j?.trades);
  const [open, setOpen] = useState<Item | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  // the chart keeps the item it opened with (new levels each tick would redraw it); the checklist follows live WebSocket ticks every second
  const liveFlow = useLiveCoinFlow(open?.sym ?? null);
  const live = useMemo<Item | null>(() => {
    if (!open) return null;
    const base = items.find((x) => x.strat === open.strat && x.sym === open.sym) ?? open;
    const price = liveFlow.price ?? base.price;
    const dist = liveFlow.price != null ? radarDist(base, liveFlow.price) : base.dist;
    const fundCur = liveFlow.fundCur ?? base.fundCur ?? null;
    const fundSet = base.fundSet ?? null;
    const fundOk = base.strat === 'xs'
      ? (fundSet != null && fundCur != null ? fundSet >= 0 && fundCur >= 0 : base.fundOk)
      : base.strat === 'xb'
        ? (fundSet != null && fundCur != null ? fundSet <= 0 && fundCur <= 0 : base.fundOk)
        : base.fundOk;
    // SQZ-A: the hour that the next 15-minute check looks at = 45 closed minutes (server) + the forming 15-minute candle (live stream)
    const w = base.strat === 'xb' ? base.win : null, b = liveFlow.bar && v?.bar === liveFlow.bar.t ? liveFlow.bar : null;
    const h1 = w && b ? { qv: w.qv + b.qv, tb: w.tb + b.tb, hi: Math.max(w.hi, b.hi), lo: Math.min(w.lo, b.lo) } : null;
    const vs1 = h1 && base.avgQv168 ? h1.qv / base.avgQv168 : base.vs1;
    const tbr1 = h1 && h1.qv > 0 ? h1.tb / h1.qv : base.tbr1;
    const br1 = h1 && w && b && h1.hi > h1.lo ? (b.c - w.o) / (h1.hi - h1.lo) : base.br1;
    // P12S: the same moment, on the last 2 hours and the 4-hour ATR
    const xs = base.strat === 'xs' && base.w2 && price != null ? xsLive(base, price, b ?? base.bar) : { bodyAtr: base.bodyAtr, br2h: base.br2h, sd: base.sd };
    return { ...base, price, dist, fundCur, fundOk, vs1, tbr1, br1, ...xs };
  }, [open, items, liveFlow, v?.bar]);
  const checkedAt = v?.builtAt ? new Date(v.builtAt).toLocaleTimeString('id-ID', { timeZone: tz, hour: '2-digit', minute: '2-digit' }) : undefined;
  return <section className="group">
    <SecHead title={<span className="rd-eye" role="img" aria-label="Radar"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3.2" /><circle cx="13.2" cy="10.8" r="0.9" fill="currentColor" stroke="none" /></svg></span>}>
      <span className="rd-head-right">
        {checkedAt ? <span className="meta">{checkedAt}</span> : null}
        <button
          type="button"
          className="rd-info-btn"
          aria-label="Cara baca radar"
          title="Cara baca radar"
          onClick={() => setGuideOpen(true)}
        >
          <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <circle cx="12" cy="12" r="9.5" />
            <path d="M12 11v5" />
            <circle cx="12" cy="7.6" r="0.9" fill="currentColor" stroke="none" />
          </svg>
        </button>
      </span>
    </SecHead>
    {!v ? (err ? <Quiet icon="error" title="Radar gagal dimuat" /> : <div style={{ padding: 12 }}><Spinner /></div>)
      : !items.length ? (v.building && !v.builtAt ? <div style={{ padding: 12 }}><Spinner /></div> : null)
      : <div className="hcards">
        {items.map((it) => {
          const held = it.held ?? (it.fundOk === false ? 'Ditahan: funding belum sesuai' : undefined);
          return (
            <button key={`${it.strat}-${it.sym}`} className={`hcard opencard${it.conf && !it.cdMs ? ' rd-ok' : ''}`} onClick={() => setOpen(it)} aria-label={`${coin(it.sym)} ${NAME[it.strat]}${it.conf && !it.cdMs ? ', konfirmasi lolos' : held ? `, ${held}` : ''}`}>
              <span className={`hc-side op-badge ${it.side === 'BUY' ? 'b' : 's'}`}>{it.side === 'BUY' ? 'B' : 'S'}</span>
              <span className="op-left">
                <span className="rd-name-row">
                  <strong className="hc-name">{coin(it.sym)}</strong>
                  {held ? <i className="rd-held-dot" role="img" aria-label={held} title={held} /> : null}
                </span>
                <span className="op-strat">{NAME[it.strat]}</span>
              </span>
              <span className="op-pnl"><Gauge it={it} /></span>
            </button>
          );
        })}
      </div>}
    {/* the sheet lives outside the card (portal): a chart inside the card switched the card's :has() styles on and off -> a laggy flash on close */}
    {open && live ? createPortal(<Sheet title={`${coin(open.sym)} · ${NAME[open.strat]} ${open.side === 'BUY' ? 'Buy' : 'Sell'}`} onClose={() => setOpen(null)}><div className="dt-sheet"><RadarChart it={open} live={live} view={v} tz={tz} cdMs={live.cdMs} /></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
    {guideOpen ? createPortal(<Sheet title="Info radar" onClose={() => setGuideOpen(false)}><div className="dt-sheet"><div className="stack rd-guide">{v ? <RadarStatus v={v} checkedAt={checkedAt} /> : null}<RadarGuide /></div></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
  </section>;
}
