'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { Quiet, SecHead, Seg, Sheet, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import type { ChartLevel } from './CandleChart';
import type { ChartBox } from './ChartBoxes';
import { type RadarItemView, type RadarView } from './radarStore';
import { useRadarItems } from './radarLive';
import { radarGauge } from '@/lib/core/radar-gauge';
import { useLiveKline } from './liveTicks';
import RadarGuide from './RadarGuide';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Radar (bot 2026.12.14.2): coins close to a P12S Direct SELL or SQZ-A BUY signal (bot rules on public Binance data, levels rebuilt
 * every H1 close, live price each second). Both enter at Market on the H1 close, no retest. The BTC regime filters live in Info radar;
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
/** a short line (owner's design): red = far or held by funding, yellow = close, full green = level broken, entry on the H1 close */
function Gauge({ it }: { it: Item }) {
  const g = radarGauge(it);
  return <span className={`rd-line ${g.tone}`} role="img" aria-label={g.label} title={g.label}><i style={{ transform: `scaleX(${g.fill})` }} /></span>;
}

function RadarChart({ it, tz }: { it: Item; tz: string }) {
  const [iv, setIv] = useState<Iv>(it.strat === 'l8' ? '15m' : it.strat === 'xs' && it.stage !== 'rtx' ? '4h' : '1h');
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
    if (it.strat === 'xb') { L.push({ price: it.level, title: '', color: '#87909c', width: 1 }); L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 }); }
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
  return <div className="stack" style={{ gap: 10 }}>
    <Seg scroll label="Timeframe" options={TFS} value={iv} onChange={(v) => setIv(v)} />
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
/** price by magnitude (as ea-service): >= 100 two decimals, >= 1 four, below 1 five significant digits; Indonesian separators */
const fp = (x: number) => {
  const a = Math.abs(x);
  return a >= 100 ? x.toLocaleString('id-ID', { minimumFractionDigits: 2, maximumFractionDigits: 2 })
    : a >= 1 ? x.toLocaleString('id-ID', { minimumFractionDigits: 4, maximumFractionDigits: 4 })
    : x.toLocaleString('id-ID', { minimumSignificantDigits: 5, maximumSignificantDigits: 5 });
};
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

/** a hairline row: icon · label + threshold · live value (+ a 40px meter whose tick is the threshold) */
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

/** every real entry gate of the coin's strategy, with the live numbers from the radar (bot 2026.12.14.2) */
function coinChecks(it: Item, v: RadarView | null): Check[] | null {
  const d = it.dist;
  const brk = (k: string, sub: string): Check => ({ k, sub, val: d == null ? '–' : d <= 0 ? 'Tembus' : atrs(d), st: d == null ? 'unknown' : d <= 0 ? 'pass' : 'wait' });
  if (it.strat === 'xs') {
    const cf = v?.confirm ?? null, top = cf?.top ?? null, r24 = v?.btcDrop ?? null;
    return [
      brk('Harga tembus low 10 H4', 'H4 tutup merah ≥ 1,2 ATR'),
      { k: 'Funding settled', sub: 'perlu ≥ 0', val: fund(it.fundSet), st: gate(it.fundSet, (x) => x >= 0) },
      { k: 'Funding berjalan', sub: 'perlu ≥ 0', val: fund(it.fundCur), st: gate(it.fundCur, (x) => x >= 0) },
      { k: 'BTC 24 jam', sub: 'perlu ≥ −3%', val: ret(r24), st: gate(r24, (x) => x >= -0.03) },
      { k: 'Top trader L/S', sub: cf && !cf.on ? 'saklar mati' : 'perlu ≥ 1,15', val: top == null ? '–' : dec(top),
        st: !cf ? 'unknown' : !cf.on ? 'pass' : gate(top, (x) => x >= 1.15) },
    ];
  }
  if (it.strat === 'xb') {
    const r4 = v?.btcRet4 ?? v?.confirm?.btcRet4 ?? null, vs = it.vs1 ?? null, tb = it.tbr1 == null ? null : share(it.tbr1);
    return [
      brk('Harga tembus high 24j', 'tutup H1 di atas level'),
      { k: 'Funding settled', sub: 'perlu ≤ 0', val: fund(it.fundSet), st: gate(it.fundSet, (x) => x <= 0) },
      { k: 'Funding berjalan', sub: 'perlu ≤ 0', val: fund(it.fundCur), st: gate(it.fundCur, (x) => x <= 0) },
      { k: 'Volume H1 (vs 7 hari)', sub: 'perlu ≥ 1,5×', val: vs == null ? '–' : `${vs.toFixed(2).replace('.', ',')}×`,
        st: gate(vs, (x) => x >= 1.5, 'wait'), meter: vs == null ? undefined : vs / 3 },
      { k: 'Pembeli agresif', sub: 'perlu ≥ 53%', val: tb == null ? '–' : `${(tb * 100).toFixed(1).replace('.', ',')}%`,
        st: gate(tb, (x) => x >= 0.53, 'wait'), meter: tb == null ? undefined : (tb - 0.4) / 0.26 },
      { k: 'BTC 4 jam', sub: 'perlu > 0%', val: ret(r4), st: gate(r4, (x) => x > 0) },
    ];
  }
  return null;
}

/** Syarat entry: compact 1-line summary bar above the chart (status dots + counter), tap to expand full live checklist */
function CoinChecklist({ it, v }: { it: Item; v: RadarView | null }) {
  const rows = coinChecks(it, v);
  if (!rows) return null;
  const ok = rows.filter((r) => r.st === 'pass').length, n = rows.length;
  const tone = rows.some((r) => r.st === 'hold') ? 'hold' : ok === n ? 'pass' : 'wait';
  return <details className="rd-gates rd-gates-mini">
    <summary className="rd-gates-sum">
      <span className="rd-gates-t">Syarat {NAME[it.strat]}</span>
      <span className="rd-gates-dots" aria-hidden="true">
        {rows.map((r) => <i key={r.k} className={r.st} />)}
      </span>
      <span className={`rd-gates-n ${tone}`}>{ok}/{n}{tone === 'hold' ? <span className="sr-only">, ada yang menahan entry</span> : null}</span>
      <svg className="rd-gates-chv" viewBox="0 0 16 16" width="14" height="14" aria-hidden="true"><path d="M4.5 6.2 8 9.8l3.5-3.6" /></svg>
    </summary>
    <div className="rd-gates-body">
      <span className={`rd-gates-bar ${tone}`} aria-hidden="true"><i style={{ transform: `scaleX(${ok / n})` }} /></span>
      <ul className="rd-gates-list">{rows.map((c) => <GateRow key={c.k} c={c} />)}</ul>
    </div>
  </details>;
}

/** level · SL · TP under the chart: three tabular columns split by hairlines; % from the level (the bot's planned entry) */
function CoinLevels({ it }: { it: Item }) {
  const ref = it.trigger, d = it.dist;
  const pct = (x: number) => `${sgn(((x - ref) / ref) * 100, 1)}%`;
  const risk = Math.abs(ref - it.sl), rr = risk > 0 ? Math.abs(it.tp - ref) / risk : null;
  const rrs = rr == null ? '' : ` · 1:${Number.isInteger(Math.round(rr * 10) / 10) ? Math.round(rr) : rr.toFixed(1).replace('.', ',')}`;
  const cols = [
    { k: it.strat === 'xs' ? 'Level jebol' : it.strat === 'xb' ? 'High 24 jam' : 'Level', v: fp(ref), sub: d == null ? '–' : d <= 0 ? 'tembus' : atrs(d), tone: d != null && d <= 0 ? 'up' : '' },
    { k: 'Stop Loss', v: fp(it.sl), sub: pct(it.sl), tone: 'down' },
    { k: 'Take Profit', v: fp(it.tp), sub: `${pct(it.tp)}${rrs}`, tone: 'up' },
  ];
  return <dl className="rd-lv">
    {cols.map((c) => <div key={c.k}><dt>{c.k}</dt><dd><strong>{c.v}</strong><small className={c.tone}>{c.sub}</small></dd></div>)}
  </dl>;
}

/** Live BTC regime rows inside Info radar: the same icons and rows as the coin checklist */
function RegimeList({ v }: { v: RadarView }) {
  const r24 = v.btcDrop, r4 = v.btcRet4 ?? v.confirm?.btcRet4 ?? null, cf = v.confirm, top = cf?.top ?? null;
  if (r24 == null && r4 == null && top == null) return null;
  const rows: Check[] = [
    { k: 'BTC 24 jam', sub: 'P12S · perlu ≥ −3%', val: ret(r24), st: gate(r24, (x) => x >= -0.03) },
    { k: 'BTC 4 jam', sub: 'SQZ-A · perlu > 0%', val: ret(r4), st: gate(r4, (x) => x > 0) },
    { k: 'Top trader L/S', sub: cf && !cf.on ? 'P12S · saklar mati' : 'P12S · perlu ≥ 1,15', val: top == null ? '–' : dec(top),
      st: !cf ? 'unknown' : !cf.on ? 'pass' : gate(top, (x) => x >= 1.15) },
  ];
  return <ul className="rd-gates-list" aria-label="Filter BTC saat ini">{rows.map((c) => <GateRow key={c.k} c={c} />)}</ul>;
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
  // the same live list as the office board (radarLive): live prices each second + the display rules
  const { view: v, err, items } = useRadarItems();
  const [open, setOpen] = useState<Item | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  // the chart keeps the item it opened with (new levels each tick would redraw it); the numbers below it follow the live list
  const live = open ? items.find((x) => x.strat === open.strat && x.sym === open.sym) ?? open : null;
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
        {[...items].sort((a, b) => radarGauge(b).fill - radarGauge(a).fill || (a.dist ?? 9) - (b.dist ?? 9) || (a.at ?? 0) - (b.at ?? 0)).map((it) => {
          const held = it.held ?? (it.fundOk === false ? 'Ditahan: funding belum sesuai' : undefined);
          return (
            <button key={`${it.strat}-${it.sym}`} className={`hcard opencard${it.conf ? ' rd-ok' : ''}`} onClick={() => setOpen(it)} aria-label={`${coin(it.sym)} ${NAME[it.strat]}${it.conf ? ', konfirmasi lolos' : held ? `, ${held}` : ''}`}>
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
    {open && live ? createPortal(<Sheet title={`${coin(open.sym)} · ${NAME[open.strat]} ${open.side === 'BUY' ? 'Buy' : 'Sell'}`} onClose={() => setOpen(null)}><div className="dt-sheet"><div className="stack" style={{ gap: 10 }}><div className="rd-top-info"><CoinLevels it={live} /><CoinChecklist it={live} v={v} /></div><RadarChart it={open} tz={tz} /></div></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
    {guideOpen ? createPortal(<Sheet title="Info radar" onClose={() => setGuideOpen(false)}><div className="dt-sheet"><div className="stack rd-guide">{v ? <RadarStatus v={v} checkedAt={checkedAt} /> : null}<RadarGuide /></div></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
  </section>;
}
