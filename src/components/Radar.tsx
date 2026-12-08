'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { px } from './client';
import { SecHead, Seg, Sheet, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import type { ChartLevel } from './CandleChart';
import { useRadar, type RadarItemView } from './radarStore';
import { radarGauge } from '@/lib/core/radar-gauge';
import RadarGuide from './RadarGuide';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Radar (8 Dec 2026, PAIR A FINAL = P12S + P12B · Pure 1:2): coins close to a bot signal, from /api/radar (bot rules on public
 * Binance data, levels rebuilt every H1 close, live price each minute). Tap a coin: chart with the signal's lines. Read only. */
type Item = RadarItemView;
const NAME = { xs: 'P12S', xb: 'P12B' } as const;
const TFS = [['15m', 'M15'], ['1h', 'H1'], ['4h', 'H4'], ['8h', 'H8'], ['1d', 'D1']] as const;
type Iv = (typeof TFS)[number][0];
const toCandle = (k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: k[5] != null ? Number(k[5]) : null } as Candle);
const fetchK = (sym: string, iv: string, limit: number) => Promise.any([
  fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv}&limit=${limit}`).then((r) => (r.ok ? r.json() : Promise.reject())),
  fetch(`/api/klines?symbol=${sym}&interval=${iv}&startTime=${Date.now() - limit * ({ '15m': 9e5, '1h': 36e5, '4h': 144e5, '8h': 288e5, '1d': 864e5 } as Record<string, number>)[iv]}&endTime=${Date.now()}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => j?.candles ?? Promise.reject()),
]).then((rows) => (Array.isArray(rows) ? rows.map(toCandle) : null)).catch(() => null);

const coin = (s: string) => s.replace(/USDT$/, '');
/** a short line (owner's design): red = far, yellow = approaching / waiting H1 RTx, full bright green = ready on next H1 close */
function Gauge({ it }: { it: Item }) {
  const g = radarGauge(it);
  return <span className={`rd-line ${g.tone}`} role="img" aria-label={g.label} title={g.label}><i style={{ transform: `scaleX(${g.fill})` }} /></span>;
}

function RadarChart({ it, tz, held }: { it: Item; tz: string; held: boolean }) {
  const [iv, setIv] = useState<Iv>(it.strat === 'xb' || it.stage === 'rtx' ? '1h' : '4h');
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
    if (it.strat === 'xs') {
      if (it.stage === 'rtx' && it.trigger !== it.level) {
        L.push({ price: it.level, title: '', color: '#87909c', dashed: true, width: 1 });
        L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 });
      } else {
        L.push({ price: it.level, title: '', color: '#5f6873', width: 1 });
      }
    }
    if (it.strat === 'xb') { L.push({ price: it.level, title: '', color: '#87909c', dashed: true, width: 1 }); L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 }); }
    L.push({ price: it.sl, title: '', color: '#cf6674', width: 1 }, { price: it.tp, title: '', color: '#389b78', width: 1 });
    return L;
  }, [it]);
  const entryLabel = it.strat === 'xb' ? 'Pemicu' : it.stage === 'rtx' ? 'RTx Low' : 'Support';
  const entryVal = it.strat === 'xb' || it.stage === 'rtx' ? it.trigger : it.level;
  return <div className="stack" style={{ gap: 10 }}>
    {held ? <span className="rd-pill">Ditahan · BTC −3%</span> : it.stage === 'rtx' ? <span className="rd-pill rtx">H1 Retest aktif</span> : null}
    <div className="rd-lvls">
      <span><span className="k">{entryLabel}</span><strong>{px(entryVal)}</strong></span>
      <span><span className="k">SL</span><strong className="neg">{px(it.sl)}</strong></span>
      <span><span className="k">TP 1:2</span><strong className="pos">{px(it.tp)}</strong></span>
    </div>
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
  const { view: v, err } = useRadar();
  const [open, setOpen] = useState<Item | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const checkedAt = v?.builtAt ? new Date(v.builtAt).toLocaleTimeString('id-ID', { timeZone: tz, hour: '2-digit', minute: '2-digit' }) : undefined;
  return <section className="group">
    <SecHead title={<span className="rd-eye" role="img" aria-label="Radar"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3.2" /><circle cx="13.2" cy="10.8" r="0.9" fill="currentColor" stroke="none" /></svg></span>}>
      <span className="rd-head-right">
        {checkedAt ? <span className="meta">{checkedAt}</span> : null}
        <button
          type="button"
          className="rd-info-btn"
          aria-label="Cara baca garis radar"
          title="Cara baca garis radar"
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
    {!v ? (err ? <p className="small mute">Gagal memuat radar.</p> : <div style={{ padding: 12 }}><Spinner /></div>)
      : !v.items.length ? <p className="small mute" style={{ margin: 0 }}>{v.building && !v.builtAt ? 'Memindai koin…' : 'Belum ada sinyal dekat.'}</p>
      : <div className="hcards">
        {[...v.items].sort((a, b) => radarGauge(b).fill - radarGauge(a).fill || (a.dist ?? 9) - (b.dist ?? 9) || (a.at ?? 0) - (b.at ?? 0)).map((it) => {
          const held = it.strat === 'xs' && v.btcDrop != null && v.btcDrop < -0.03;
          return (
            <button key={`${it.strat}-${it.sym}`} className="hcard opencard" onClick={() => setOpen(it)}>
              <span className={`hc-side op-badge ${it.side === 'BUY' ? 'b' : 's'}`}>{it.side === 'BUY' ? 'B' : 'S'}</span>
              <span className="op-left">
                <span className="rd-name-row">
                  <strong className="hc-name">{coin(it.sym)}</strong>
                  {held ? <i className="rd-held-dot" role="img" aria-label="Ditahan: BTC turun lebih dari 3% dalam 24 jam" title="Ditahan: BTC turun lebih dari 3% dalam 24 jam" /> : null}
                </span>
                <span className="op-strat">{NAME[it.strat]}{it.stage === 'rtx' ? ' · RTx' : ''}</span>
              </span>
              <span className="op-pnl"><Gauge it={it} /></span>
            </button>
          );
        })}
      </div>}
    {/* the sheet lives outside the card (portal): a chart inside the card switched the card's :has() styles on and off -> a laggy flash on close */}
    {open ? createPortal(<Sheet title={`${coin(open.sym)} · ${NAME[open.strat]} ${open.side === 'BUY' ? 'Buy' : 'Sell'}`} onClose={() => setOpen(null)}><div className="dt-sheet"><RadarChart it={open} tz={tz} held={open.strat === 'xs' && v?.btcDrop != null && v.btcDrop < -0.03} /></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
    {guideOpen ? createPortal(<Sheet title="Cara baca garis radar" onClose={() => setGuideOpen(false)}><div className="dt-sheet"><RadarGuide /></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
  </section>;
}
