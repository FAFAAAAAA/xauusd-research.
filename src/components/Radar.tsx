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
 * every H1 close, live price each second). Both enter at Market on the H1 close, no retest. The BTC regime filters sit in a strip
 * under the title, the dual funding gate of each coin in its sheet. 'l8' / 'ob' and the stages 'wait_green' / 'rtx' are retired and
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
/** BTC return (fraction) as percent, 1 decimal */
const ret = (x: number | null | undefined) => (x == null ? '–' : `${sgn(x * 100, 1)}%`);
/** funding rate (fraction per 8 h, as Binance gives it) as percent, 4 decimals */
const fund = (x: number | null | undefined) => (x == null ? '–' : `${sgn(x * 100, 4)}%`);
/** taker-buy share: a fraction from the server; a value above 1 is already a percent */
const share = (x: number) => (x > 1 ? x / 100 : x);

/** the three BTC regime filters, live. Amber only when the filter holds a strategy now. */
function Regime({ v }: { v: RadarView }) {
  const r24 = v.btcDrop, r4 = v.btcRet4 ?? v.confirm?.btcRet4 ?? null, cf = v.confirm, top = cf?.top ?? null;
  if (r24 == null && r4 == null && top == null) return null;
  const cells: Array<{ k: string; val: string; st: string; hold: boolean }> = [
    { k: 'BTC 24 jam', val: ret(r24), hold: r24 != null && r24 < -0.03, st: r24 == null ? 'belum ada data' : r24 < -0.03 ? 'P12S ditahan' : 'P12S boleh' },
    { k: 'BTC 4 jam', val: ret(r4), hold: r4 != null && r4 <= 0, st: r4 == null ? 'belum ada data' : r4 <= 0 ? 'SQZ-A ditahan' : 'SQZ-A boleh' },
    { k: 'L/S top trader', val: top == null ? '–' : dec(top), hold: !!cf?.on && top != null && top < 1.15,
      st: !cf?.on ? 'saklar mati' : top == null ? 'belum ada data' : top < 1.15 ? 'P12S ditahan' : 'P12S boleh' },
  ];
  return <ul className="rd-reg" aria-label="Filter BTC saat ini">
    {cells.map((c) => <li key={c.k} className={c.hold ? 'held' : ''}><small>{c.k}</small><b>{c.val}</b><i>{c.st}</i></li>)}
  </ul>;
}

/** the gates of one coin: dual funding (both strategies), and for SQZ-A the volume surge and aggressive buyers of the last closed H1 */
function Gates({ it }: { it: Item }) {
  const sell = it.strat === 'xs', buy = it.strat === 'xb';
  if (!sell && !buy) return null;
  const g = radarGauge(it), need = sell ? '≥ 0' : '≤ 0';
  const fOk = (x: number | null | undefined) => (x == null ? null : sell ? x >= 0 : x <= 0);
  const noData = it.fundSet == null || it.fundCur == null;
  const tag = it.fundOk === false ? (noData ? 'Data funding belum terbaca' : 'Ditahan funding') : it.fundOk ? 'Funding lolos' : null;
  const fRow = (k: string, x: number | null | undefined) => {
    const ok = fOk(x);
    return <li key={k}><span className="k">{k}</span><span className={`rd-stat-st${ok === false ? ' hold' : ''}`}>{ok == null ? 'belum terbaca' : ok ? 'lolos' : 'ditahan'}</span><strong>{fund(x)}<span className="mute"> / perlu {need}</span></strong></li>;
  };
  const tb = it.tbr1 == null ? null : share(it.tbr1);
  return <div className="rd-stat-block">
    <div className="rd-stat-head"><strong>{sell ? 'Syarat SELL' : 'Syarat BUY'}</strong>{tag ? <span className={`rd-stat-tag${it.fundOk === false ? ' hold' : ''}`}>{tag}</span> : null}</div>
    <p className="rd-stat-note">{it.held ?? g.label}</p>
    <ul className="rd-stat-list cf">
      {fRow('Funding terakhir (sudah dibayar)', it.fundSet)}
      {fRow('Funding berjalan (perkiraan)', it.fundCur)}
      {buy && it.vs1 != null ? <li><span className="k">Volume H1 terakhir vs rata-rata 7 hari</span><span className="rd-stat-st">{it.vs1 >= 1.5 ? 'cukup' : 'kurang'}</span><strong>{it.vs1.toFixed(1).replace('.', ',')}×<span className="mute"> / perlu ≥ 1,5×</span></strong></li> : null}
      {buy && tb != null ? <li><span className="k">Pembeli agresif H1 terakhir</span><span className="rd-stat-st">{tb >= 0.53 ? 'cukup' : 'kurang'}</span><strong>{Math.round(tb * 100)}%<span className="mute"> / perlu ≥ 53%</span></strong></li> : null}
    </ul>
  </div>;
}

/** live status at the top of Info radar: the same BTC filters as the strip on the card */
function RadarStatus({ v, checkedAt }: { v: RadarView; checkedAt?: string }) {
  return <section className="si-card rd-live" aria-label="Status live">
    <div className="rd-live-head"><h3>Status live</h3><span>diperbarui tiap menit{checkedAt ? ` · radar ${checkedAt}` : ''}</span></div>
    <Regime v={v} />
    <p className="rd-stat-note">Funding dicek per koin: ketuk koin di radar untuk melihatnya.</p>
  </section>;
}

export default function Radar({ tz }: { tz: string }) {
  useEffect(() => { import('./CandleChart').catch(() => undefined); }, []);   // chart code ready before the first tap
  // the same live list as the office board (radarLive): live prices each second + the display rules
  const { view: v, err, items } = useRadarItems();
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
    {v ? <Regime v={v} /> : null}
    {!v ? (err ? <Quiet icon="error" title="Radar gagal dimuat" /> : <div style={{ padding: 12 }}><Spinner /></div>)
      : !items.length ? (v.building && !v.builtAt ? <div style={{ padding: 12 }}><Spinner /></div> : <Quiet title="Belum ada koin dekat sinyal" sub="P12S dan SQZ-A dicek tiap H1 tutup." />)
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
                <span className="op-strat">{NAME[it.strat]}{it.fundOk === false ? ' · ditahan funding' : ''}</span>
              </span>
              <span className="op-pnl"><Gauge it={it} /></span>
            </button>
          );
        })}
      </div>}
    {/* the sheet lives outside the card (portal): a chart inside the card switched the card's :has() styles on and off -> a laggy flash on close */}
    {open ? createPortal(<Sheet title={`${coin(open.sym)} · ${NAME[open.strat]} ${open.side === 'BUY' ? 'Buy' : 'Sell'}`} onClose={() => setOpen(null)}><div className="dt-sheet"><div className="stack" style={{ gap: 12 }}><Gates it={open} /><RadarChart it={open} tz={tz} /></div></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
    {guideOpen ? createPortal(<Sheet title="Info radar" onClose={() => setGuideOpen(false)}><div className="dt-sheet"><div className="stack rd-guide">{v ? <RadarStatus v={v} checkedAt={checkedAt} /> : null}<RadarGuide /></div></div></Sheet>, (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body) : null}
  </section>;
}
