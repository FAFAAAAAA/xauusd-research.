'use client';
import { useEffect, useMemo, useState } from 'react';
import dynamic from 'next/dynamic';
import { createPortal } from 'react-dom';
import { Seg, Sheet, Spinner } from './Status';
import type { Candle } from '@/lib/core/types';
import type { ChartLevel } from './CandleChart';
import { useRadar, type RadarItemView } from './radarStore';

const CandleChart = dynamic(() => import('./CandleChart'), { ssr: false });

/* Radar (Trade page under "Posisi terbuka"; ALTS + BIGB): coins close to a bot signal, from /api/radar
 * (bot rules on public Binance data, levels rebuilt every H4 close, live price & BTC 24h projection every 15-60s). */
type Item = RadarItemView;
const NAME = { a2: 'ALTS', bh: 'BIGB' } as const;
const TFS = [['15m', 'M15'], ['1h', 'H1'], ['4h', 'H4'], ['8h', 'H8'], ['1d', 'D1']] as const;
type Iv = (typeof TFS)[number][0];
const toCandle = (k: any[]) => ({ time: Number(k[0]), open: Number(k[1]), high: Number(k[2]), low: Number(k[3]), close: Number(k[4]), volume: k[5] != null ? Number(k[5]) : null } as Candle);
const fetchK = (sym: string, iv: string, limit: number) => Promise.any([
  fetch(`https://fapi.binance.com/fapi/v1/klines?symbol=${sym}&interval=${iv}&limit=${limit}`).then((r) => (r.ok ? r.json() : Promise.reject())),
  fetch(`/api/klines?symbol=${sym}&interval=${iv}&startTime=${Date.now() - limit * ({ '15m': 9e5, '1h': 36e5, '4h': 144e5, '8h': 288e5, '1d': 864e5 } as Record<string, number>)[iv]}&endTime=${Date.now()}`).then((r) => (r.ok ? r.json() : Promise.reject())).then((j) => j?.candles ?? Promise.reject()),
]).then((rows) => (Array.isArray(rows) ? rows.map(toCandle) : null)).catch(() => null);

const coin = (s: string) => s.replace(/USDT$/, '');
const fmtPx = (n: number | null) => {
  if (n == null || !Number.isFinite(n)) return '—';
  const a = Math.abs(n);
  const d = a >= 1000 ? 1 : a >= 100 ? 2 : a >= 1 ? 3 : a >= 0.01 ? 4 : 6;
  return n.toLocaleString('en-US', { minimumFractionDigits: d, maximumFractionDigits: d });
};
const fmtPct = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${Math.abs(v * 100).toFixed(1).replace('.', ',')}%`;

/** how close a coin is to its signal, 0..1 (1 = the level is already passed, waiting for the candle close) */
const closeness = (it: Item) => (it.dist == null ? 0 : Math.min(1, Math.max(0, 1 - it.dist)));
const passed = (it: Item) => it.dist != null && it.dist <= 0;
const sayClose = (it: Item) => (passed(it) ? 'sudah lolos level, tunggu candle tutup' : `${Math.round(closeness(it) * 100)}% menuju level`);
/** 1..4 active steps: 1 = red, 2-3 = amber, 4 = green (level passed) */
const steps = (it: Item): number => {
  if (passed(it)) return 4;
  const d = it.dist ?? 1;
  return d <= 0.33 ? 3 : d <= 0.66 ? 2 : 1;
};

/** 4-tick precision telemetry gauge: 1/4 red, 2-3/4 amber, 4/4 green */
function Gauge({ it, held }: { it: Item; held: boolean }) {
  const n = steps(it);
  const tone = held ? 'held' : n === 4 ? 'go' : n >= 2 ? 'near' : 'far';
  const label = held ? 'Tahan' : n === 4 ? 'Lolos' : `${n * 25}%`;
  return (
    <span className={`rd-meter ${tone}`} role="img" aria-label={sayClose(it)} title={sayClose(it)}>
      <span className="rd-mlab">{label}</span>
      <span className="rd-ticks" aria-hidden>
        {[1, 2, 3, 4].map((k) => <i key={k} className={k <= n ? 'on' : ''} />)}
      </span>
    </span>
  );
}

function RadarChart({ it, tz, held }: { it: Item; tz: string; held: boolean }) {
  const [iv, setIv] = useState<Iv>(it.strat === 'bh' ? '1h' : '4h');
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
  const levels = useMemo<ChartLevel[]>(() => {
    const L: ChartLevel[] = [];
    if (it.strat === 'a2') L.push({ price: it.level, title: '', color: '#5f6873', width: 1 });
    if (it.strat === 'bh') { L.push({ price: it.level, title: '', color: '#87909c', dashed: true, width: 1 }); L.push({ price: it.trigger, title: '', color: '#5f6873', width: 1 }); }
    L.push({ price: it.sl, title: '', color: '#cf6674', width: 1 }, { price: it.tp, title: '', color: '#389b78', width: 1 });
    return L;
  }, [it]);
  const target = it.strat === 'bh' ? it.trigger : it.level;
  const noteTone = held ? 'warn' : passed(it) ? 'go' : '';
  return <div className="stack" style={{ gap: 10 }}>
    <div className="rd-strip">
      <div><span className="k">Harga</span><strong>{fmtPx(it.price)}</strong></div>
      <div><span className="k">{it.strat === 'bh' ? 'Pemicu' : 'Support'}</span><strong>{fmtPx(target)}</strong></div>
      <div><span className="k">SL</span><strong className="neg">{fmtPx(it.sl)}</strong></div>
      <div><span className="k">TP 2R</span><strong className="pos">{fmtPx(it.tp)}</strong></div>
    </div>
    <p className={`rd-note ${noteTone}`}>
      <span>{it.status}</span>
      {it.note ? <span className="rd-note-sub">{it.note}</span> : null}
    </p>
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
  const btcHeld = v?.btcDrop != null && v.btcDrop < -0.04;
  const sorted = useMemo(
    () => (v?.items ? [...v.items].sort((a, b) => steps(b) - steps(a) || (a.dist ?? 9) - (b.dist ?? 9) || (a.at ?? 0) - (b.at ?? 0)) : []),
    [v?.items],
  );
  const checkedAt = v?.builtAt ? new Date(v.builtAt).toLocaleTimeString('id-ID', { timeZone: tz, hour: '2-digit', minute: '2-digit' }) : '';

  return <section className="group rd-card">
    <div className="rd-head">
      <div className="rd-id">
        <span className="rd-eye" aria-hidden>
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
            <circle cx="12" cy="12" r="8.5" opacity="0.35" />
            <circle cx="12" cy="12" r="4.5" opacity="0.65" />
            <path d="M12 12l5.8-5.8" />
            <circle cx="12" cy="12" r="1.4" fill="currentColor" stroke="none" />
          </svg>
        </span>
        <div className="rd-title">
          <div className="rd-title-row">
            <h2>Radar</h2>
            {sorted.length ? <span className="rd-count">{sorted.length}</span> : null}
          </div>
          {checkedAt ? <span className="rd-stamp">Dicek {checkedAt}</span> : null}
        </div>
      </div>
      {v?.btcDrop != null ? (
        <span className={`rd-btc ${btcHeld ? 'is-held' : ''}`} title="Proyeksi perubahan BTC 24 jam pada close H4 berikutnya">
          <i className="rd-dot" aria-hidden />
          <span>BTC 24j <strong>{fmtPct(v.btcDrop)}</strong>{btcHeld ? ' · ALTS ditahan' : ''}</span>
        </span>
      ) : null}
    </div>

    {!v ? (
      err ? <p className="small mute rd-empty">Radar belum bisa dimuat, dicoba lagi otomatis.</p>
        : <div className="rd-skel" aria-label="Memuat radar"><span /><span /><span /></div>
    ) : !sorted.length ? (
      <div className="rd-empty">
        <p className="small mute">{v.building && !v.builtAt ? 'Radar sedang menghitung semua koin (± 1 menit)…' : 'Belum ada koin yang dekat level sinyal.'}</p>
      </div>
    ) : (
      <div className="rd-list">
        {sorted.map((it) => {
          const held = it.strat === 'a2' && btcHeld;
          const readyNow = passed(it) && !held;
          const target = it.strat === 'bh' ? it.trigger : it.level;
          const pctGap = it.price != null && target > 0 ? Math.abs(it.price - target) / it.price : null;
          return (
            <button key={`${it.strat}-${it.sym}`} className={`rd-row${readyNow ? ' is-go' : ''}${held ? ' is-held' : ''}`} onClick={() => setOpen(it)}>
              <span className={`rd-side ${it.side === 'BUY' ? 'b' : 's'}`} aria-label={it.side}>{it.side === 'BUY' ? 'B' : 'S'}</span>
              <span className="rd-mid">
                <span className="rd-top">
                  <strong className="rd-sym">{coin(it.sym)}</strong>
                  <span className="rd-strat">{NAME[it.strat]}</span>
                  {held ? <span className="rd-held-tag">Ditahan</span> : null}
                </span>
                <span className="rd-sub">
                  <span>{fmtPx(it.price)}</span>
                  <span className="rd-arr" aria-hidden>→</span>
                  <span>{fmtPx(target)}</span>
                  {pctGap != null ? <span className="rd-gap">· {passed(it) ? 'lolos' : `${(pctGap * 100).toFixed(1).replace('.', ',')}%`}</span> : null}
                </span>
              </span>
              <span className="rd-right">
                <Gauge it={it} held={held} />
                <span className="rd-chev" aria-hidden>›</span>
              </span>
            </button>
          );
        })}
      </div>
    )}

    {open ? createPortal(
      <Sheet title={`${coin(open.sym)} · ${NAME[open.strat]} ${open.side === 'BUY' ? 'Buy' : 'Sell'}`} onClose={() => setOpen(null)}>
        <div className="dt-sheet"><RadarChart it={open} tz={tz} held={open.strat === 'a2' && btcHeld} /></div>
      </Sheet>,
      (document.querySelector('.apple-shell') as HTMLElement | null) ?? document.body,
    ) : null}
  </section>;
}
