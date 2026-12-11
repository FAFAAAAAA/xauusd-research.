'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { px } from './client';
import { SecHead, Seg, Sheet, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import type { ChartLevel } from './CandleChart';
import { useRadar, type RadarItemView, type RadarView } from './radarStore';
import { radarDist, radarGauge } from '@/lib/core/radar-gauge';
import { useLiveKline, useLivePrices } from './liveTicks';
import { strategyStudies } from '@/lib/core/strategy-lines';
import RadarGuide from './RadarGuide';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Radar (8 Dec 2026, PAIR A FINAL = P12S + P12B · Pure 1:2; 10 Dec: + L8 and the confirmation filters): coins close to a bot
 * signal, from /api/radar (bot rules on public Binance data, levels rebuilt every H1 close, live price and L8 each minute).
 * Above the list: the L8 trigger and the two confirmation filters, so a held or quiet radar explains itself. Read only. */
type Item = RadarItemView;
const NAME = { xs: 'P12S', xb: 'P12B', l8: 'L8' } as const;
const IV_MS = { '15m': 9e5, '1h': 36e5, '4h': 144e5, '8h': 288e5, '1d': 864e5 } as const;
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

function RadarChart({ it, tz }: { it: Item; tz: string }) {
  const [iv, setIv] = useState<Iv>(it.strat === 'l8' ? '15m' : it.strat === 'xb' || it.stage === 'rtx' ? '1h' : '4h');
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
  // the strategy's own trend lines (EMA50 D1 / EMA200 H1 / SuperTrend+ H4), higher-timeframe data refreshed every 5 minutes
  const [htf, setHtf] = useState<{ d1?: Candle[]; h1?: Candle[]; h4?: Candle[] }>({});
  useEffect(() => {
    let off = false;
    const load = async () => {
      const [d1, h1, h4] = await Promise.all([
        it.strat !== 'l8' ? fetchK(it.sym, '1d', 400) : null,
        it.strat === 'xb' ? fetchK(it.sym, '1h', 1000) : null,
        it.strat === 'l8' ? fetchK(it.sym, '4h', 1000) : null,
      ]);
      if (!off) setHtf({ d1: d1 ?? undefined, h1: h1 ?? undefined, h4: h4 ?? undefined });
    };
    load(); const id = window.setInterval(() => { if (document.visibilityState === 'visible') load(); }, 300_000);
    return () => { off = true; window.clearInterval(id); };
  }, [it.sym, it.strat]);
  const studies = useMemo(() => (data ? strategyStudies(it.strat, data.candles, IV_MS[data.iv], htf) : undefined), [data, htf, it.strat]);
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
    L.push({ price: it.sl, title: '', color: '#cf6674', width: 1 }, { price: it.tp, title: '', color: '#389b78', width: 1 });
    return L;
  }, [it]);
  return <div className="stack" style={{ gap: 10 }}>
    <Seg scroll label="Timeframe" options={TFS} value={iv} onChange={(v) => setIv(v)} />
    <div className="chartbox trade-review-chart rd-chart">
      {data && ready ? <CandleChart candles={data.candles} timezone={tz} fitKey={`radar-${it.sym}-${data.iv}`} drawKey={it.sym} initialBars={90} levels={levels} studies={studies} tf={{ options: TFS, value: iv, onChange: setIv }} />
        : err ? <div className="empty">Chart tidak bisa dimuat.</div> : <div className="empty">{ready ? <Spinner /> : null}</div>}
      {data && ready && data.iv !== iv && !err ? <div className="cv-loading"><Spinner /></div> : null}
    </div>
  </div>;
}

const pct = (x: number) => `${x >= 0 ? '+' : '−'}${Math.abs(x * 100).toFixed(2).replace('.', ',')}%`;
const dec = (x: number) => x.toFixed(2).replace('.', ',').replace('-', '−');
/** a short progress line in the radar's own colours: full and green only when the condition is met */
function Meter({ fill, label }: { fill: number; label: string }) {
  const f = Math.min(1, Math.max(0, fill)), tone = f >= 1 ? 'go' : f >= 0.5 ? 'near' : 'far';
  return <span className={`rd-line ${tone}`} role="img" aria-label={label}><i style={{ transform: `scaleX(${Math.max(0.04, f)})` }} /></span>;
}
/** the L8 trigger and the confirmation filters, live: explains why the radar is quiet or why a coin is held */
function RadarStatus({ v, checkedAt }: { v: RadarView; checkedAt?: string }) {
  const l8 = v.l8, cf = v.confirm;
  if (!l8 && !cf) return null;
  const topOk = cf?.top == null || cf.top >= 1.15;
  const retOk = cf?.retail == null || cf.retailMean == null || cf.retail <= cf.retailMean;
  return <section className="si-card rd-live" aria-label="Status live">
    <div className="rd-live-head"><h3>Status live</h3><span>diperbarui tiap menit{checkedAt ? ` · radar ${checkedAt}` : ''}</span></div>
    <div className="rd-stat">
    {l8 ? <div className="rd-stat-block">
      <div className="rd-stat-head"><strong>Pemicu L8</strong><span className={l8.on ? (l8.ready ? 'rd-stat-tag go' : 'rd-stat-tag') : 'rd-stat-tag'}>{!l8.on ? 'Mati di Kontrol bot' : l8.ready ? 'Siap' : 'Belum siap'}</span></div>
      {l8.on ? <ul className="rd-stat-list">
        <li><span className="k">BTC naik 2 jam</span><Meter fill={(l8.br2 ?? 0) / 0.01} label={`BTC 2 jam ${l8.br2 == null ? 'tidak terbaca' : pct(l8.br2)} dari syarat +1,00%`} /><strong>{l8.br2 == null ? '—' : pct(l8.br2)}<span className="mute"> / +1,00%</span></strong></li>
        <li><span className="k">Smart money BTC</span><Meter fill={(l8.div ?? 0) / 0.55} label={`Smart money ${l8.div == null ? 'tidak terbaca' : dec(l8.div)} dari syarat 0,55`} /><strong>{l8.div == null ? '—' : dec(l8.div)}<span className="mute"> / 0,55</span></strong></li>
      </ul> : null}
      {l8.on ? <p className="rd-stat-note">Bot juga butuh ≥ 3 sinyal L8 dalam 1 jam dan SuperTrend+ H4 koin naik. Koin di radar sudah lolos SuperTrend+.</p> : null}
    </div> : null}
    {cf ? <div className="rd-stat-block">
      <div className="rd-stat-head"><strong>Filter konfirmasi</strong><span className="rd-stat-tag">{cf.on ? 'Nyala' : 'Mati di Kontrol bot'}</span></div>
      <ul className="rd-stat-list cf">
        <li><span className="k">P12S · L/S top trader BTC</span><span className={`rd-stat-st${cf.on && !topOk ? ' hold' : ''}`}>{!cf.on ? 'tidak dipakai' : topOk ? 'SELL boleh' : 'SELL ditahan'}</span><strong>{cf.top == null ? '—' : dec(cf.top)}<span className="mute"> / min 1,15</span></strong></li>
        <li><span className="k">P12B · L/S ritel BTC</span><span className={`rd-stat-st${cf.on && !retOk ? ' hold' : ''}`}>{!cf.on ? 'tidak dipakai' : retOk ? 'BUY boleh' : 'BUY ditahan'}</span><strong>{cf.retail == null ? '—' : dec(cf.retail)}<span className="mute"> / rata-rata {cf.retailMean == null ? '—' : dec(cf.retailMean)}</span></strong></li>
      </ul>
    </div> : null}
    </div>
  </section>;
}

export default function Radar({ tz }: { tz: string }) {
  useEffect(() => { import('./CandleChart').catch(() => undefined); }, []);   // chart code ready before the first tap
  const { view: v, err } = useRadar();
  // live prices (Binance stream, each second): the bars and the order move between the minute polls
  const live = useLivePrices(v?.items.map((x) => x.sym) ?? []);
  const items = useMemo(() => (v?.items ?? []).map((x) => {
    const p = live[x.sym]; return p == null ? x : { ...x, price: p, dist: radarDist(x, p) };
  }), [v, live]);
  const [open, setOpen] = useState<Item | null>(null);
  const [guideOpen, setGuideOpen] = useState(false);
  const checkedAt = v?.builtAt ? new Date(v.builtAt).toLocaleTimeString('id-ID', { timeZone: tz, hour: '2-digit', minute: '2-digit' }) : undefined;
  return <section className="group">
    <SecHead title={<span className="rd-eye" role="img" aria-label="Radar"><svg viewBox="0 0 24 24" width="24" height="24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d="M2.5 12s3.5-6.5 9.5-6.5S21.5 12 21.5 12s-3.5 6.5-9.5 6.5S2.5 12 2.5 12z" /><circle cx="12" cy="12" r="3.2" /><circle cx="13.2" cy="10.8" r="0.9" fill="currentColor" stroke="none" /></svg></span>}>
      <span className="rd-head-right">
        {v?.btcDrop != null ? (() => {
          const held = v.btcDrop < -0.03, txt = `${v.btcDrop >= 0 ? '+' : '−'}${Math.abs(v.btcDrop * 100).toFixed(1).replace('.', ',')}%`;
          const why = `BTC 24 jam ${txt}${held ? ': P12S ditahan (batas −3%)' : ' (P12S ditahan bila di bawah −3%)'}`;
          return <span className={`rd-btc${held ? ' held' : ''}`} role="img" aria-label={why} title={why}>{txt}</span>;
        })() : null}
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
    {!v ? (err ? <p className="small mute">Gagal memuat radar.</p> : <div style={{ padding: 12 }}><Spinner /></div>)
      : !v.items.length ? <p className="small mute" style={{ margin: 0 }}>{v.building && !v.builtAt ? 'Memindai koin…' : 'Belum ada koin yang dekat sinyal. Bot tetap memantau tiap jam (L8 tiap 5 menit).'}</p>
      : <div className="hcards">
        {[...items].sort((a, b) => radarGauge(b).fill - radarGauge(a).fill || (a.dist ?? 9) - (b.dist ?? 9) || (a.at ?? 0) - (b.at ?? 0)).map((it) => {
          const held = it.held;
          return (
            <button key={`${it.strat}-${it.sym}`} className={`hcard opencard${it.conf ? ' rd-ok' : ''}`} onClick={() => setOpen(it)} aria-label={`${coin(it.sym)} ${NAME[it.strat]}${it.conf ? ', konfirmasi lolos' : held ? `, ${held}` : ''}`}>
              <span className={`hc-side op-badge ${it.side === 'BUY' ? 'b' : 's'}`}>{it.side === 'BUY' ? 'B' : 'S'}</span>
              <span className="op-left">
                <span className="rd-name-row">
                  <strong className="hc-name">{coin(it.sym)}</strong>
                  {held ? <i className="rd-held-dot" role="img" aria-label={held} title={held} /> : null}
                </span>
                <span className="op-strat">{NAME[it.strat]}{it.stage === 'rtx' ? ' · RTx' : ''}</span>
              </span>
              <span className="op-pnl"><Gauge it={it} /></span>
            </button>
          );
        })}
      </div>}
    {/* the sheet lives outside the card (portal): a chart inside the card switched the card's :has() styles on and off -> a laggy flash on close */}
    {open ? createPortal(<Sheet title={`${coin(open.sym)} · ${NAME[open.strat]} ${open.side === 'BUY' ? 'Buy' : 'Sell'}`} onClose={() => setOpen(null)}><div className="dt-sheet"><RadarChart it={open} tz={tz} /></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
    {guideOpen ? createPortal(<Sheet title="Info radar" onClose={() => setGuideOpen(false)}><div className="dt-sheet"><div className="stack rd-guide">{v ? <RadarStatus v={v} checkedAt={checkedAt} /> : null}<RadarGuide /></div></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
  </section>;
}
