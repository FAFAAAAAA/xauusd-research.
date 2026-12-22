'use client';
import { useEffect, useRef, useState } from 'react';
import {
  createChart, ColorType, CrosshairMode, LineStyle, TrackingModeExitMode,
  type IChartApi, type ISeriesApi, type UTCTimestamp, type SeriesMarker, type IPriceLine, type Logical,
} from 'lightweight-charts';
import { TradePositionOverlay, type TradePosition } from '@/components/TradePositionOverlay';
import { DrawingsPrimitive, EMPTY, FIB, fibPrice, loadDraw, posEnd, saveDraw, type Drawings, type Kind, type T4 } from '@/components/ChartDrawings';
import { BoxesPrimitive, type ChartBox } from '@/components/ChartBoxes';
import type { Candle } from '@/lib/core/types';
import { tzOffsetMinutes } from '@/lib/core/time';

export interface ChartZone { id: string; low: number; high: number; kind: string }
export interface ChartMarker { time: number; text: string; position: 'above' | 'below'; shape: 'circle' | 'square' | 'arrowUp' | 'arrowDown' }

/* Candle colours like TradingView (owner's choice, 14 Nov 2026): blue up, red down, on every chart of the website. */
export const CANDLE_UP = '#2962FF', CANDLE_DOWN = '#F23645';

/* Indicators (29 Nov 2026, TradingView-like tools): choice remembered on this device for every chart. */
type Ind = { vol: boolean; e20: boolean; e50: boolean; e200: boolean; rsi: boolean };
const IND0: Ind = { vol: false, e20: false, e50: false, e200: false, rsi: false };
const loadInd = (): Ind => { try { return { ...IND0, ...JSON.parse(localStorage.getItem('chart-ind') || '{}') }; } catch { return IND0; } };
const emaOf = (v: number[], n: number) => { const k = 2 / (n + 1), o: number[] = []; let e = v[0]; for (let i = 0; i < v.length; i++) { e = i ? v[i] * k + e * (1 - k) : v[0]; o.push(e); } return o; };
const rsiOf = (v: number[], n = 14) => {
  const o: Array<number | null> = [null]; let g = 0, l = 0;
  for (let i = 1; i < v.length; i++) {
    const d = v[i] - v[i - 1], up = Math.max(d, 0), dn = Math.max(-d, 0);
    if (i <= n) { g += up / n; l += dn / n; o.push(i === n ? (l === 0 ? 100 : 100 - 100 / (1 + g / l)) : null); }
    else { g = (g * (n - 1) + up) / n; l = (l * (n - 1) + dn) / n; o.push(l === 0 ? 100 : 100 - 100 / (1 + g / l)); }
  }
  return o;
};
const digitsOf = (p: number) => (p >= 1000 ? 2 : p >= 10 ? 3 : p >= 1 ? 4 : p >= 0.01 ? 5 : 7);

type Tool = '' | 'trend' | 'hline' | 'rect' | 'fib' | 'long' | 'short' | 'erase';
type Hit = { kind: Kind; i: number; end: number };
const NO_ZONES: ChartZone[] = [], NO_MARKERS: ChartMarker[] = [];   // stable defaults: a new [] each render would re-run the data effects

/**
 * Candlestick chart. lightweight-charts renders in UTC, so times are
 * shifted by the display timezone offset (DST-aware per candle) for the axis only.
 * With drawKey or position: TradingView-like tools (drawings, indicators, full screen).
 */
export interface ChartLevel { price: number; title: string; color: string; dashed?: boolean; width?: 1 | 2 | 3 }
export interface ChartTf { options: ReadonlyArray<readonly [string, string]>; value: string; onChange: (v: any) => void }

export default function CandleChart({ candles, zones = NO_ZONES, markers = NO_MARKERS, timezone = 'UTC', fitKey, position, drawKey, initialBars, tf, levels, boxes, unit }:
  { candles: Candle[]; zones?: ChartZone[]; markers?: ChartMarker[]; timezone?: string; fitKey?: string; position?: TradePosition; drawKey?: string; initialBars?: number; tf?: ChartTf; levels?: ChartLevel[]; boxes?: ChartBox[]; /** $ made per 1.0 of price in the trade's favour (position size); without it only % is shown */ unit?: number | null }) {
  const box = useRef<HTMLDivElement>(null);
  const chart = useRef<IChartApi | null>(null);
  const series = useRef<ISeriesApi<'Candlestick'> | null>(null);
  const lines = useRef<IPriceLine[]>([]);
  const focus = useRef<() => void>(() => {});
  const lastFit = useRef<string | undefined>(undefined);
  const lastKey = useRef<string | undefined>(undefined);
  const tools = !!(drawKey || position);
  const candlesRef = useRef(candles); candlesRef.current = candles;

  useEffect(() => {
    if (!box.current) return;
    // colours follow the theme tokens (light / dark)
    const css = getComputedStyle(box.current);
    const v = (k: string, d: string) => css.getPropertyValue(k).trim() || d;
    const up = CANDLE_UP, dn = CANDLE_DOWN;
    const c = createChart(box.current, {
      autoSize: true,
      layout: { background: { type: ColorType.Solid, color: v('--surface', '#ffffff') }, textColor: v('--mute', '#8a94a6'), fontFamily: "-apple-system, BlinkMacSystemFont, system-ui, sans-serif" },
      grid: { vertLines: { visible: false }, horzLines: { visible: false } },   // plain background (owner's choice, 9 Nov 2026)
      crosshair: { mode: CrosshairMode.Normal, vertLine: { style: LineStyle.Solid, width: 1 }, horzLine: { style: LineStyle.Solid, width: 1 } },   // solid, not dashed (owner, 22 Dec 2026)
      // touch: the crosshair shows only while a finger holds the chart (long press), like TradingView's app; a tap stays a tap
      trackingMode: { exitMode: TrackingModeExitMode.OnTouchEnd },
      rightPriceScale: { scaleMargins: { top: 0.14, bottom: 0.14 }, borderColor: v('--line', '#e4e7ec') },
      timeScale: { borderColor: v('--line', '#e4e7ec'), timeVisible: true, secondsVisible: false, rightOffset: 6, barSpacing: 9, minBarSpacing: 0.4 },   // allow zooming far out (years of candles)
      // like TradingView: drag the price or time axis to stretch it, double-tap the axis to reset
      handleScale: { axisPressedMouseMove: { time: true, price: true }, axisDoubleClickReset: { time: true, price: true }, mouseWheel: true, pinch: true },
    });
    series.current = c.addCandlestickSeries({
      upColor: up, borderUpColor: up, wickUpColor: up,
      downColor: dn, borderDownColor: dn, wickDownColor: dn,
      priceFormat: { type: 'price', precision: 2, minMove: 0.01 },
      priceLineVisible: !position || position.exit == null, lastValueVisible: true, priceLineStyle: LineStyle.Solid,   // solid live-price line on radar & open positions
    });
    chart.current = c;
    return () => { c.remove(); chart.current = null; series.current = null; lines.current = []; shown.current = null; };
  }, []);

  const shift = (t: number) => ((t + tzOffsetMinutes(t, timezone) * 60_000) / 1000) as UTCTimestamp;
  const digits = digitsOf(candles[candles.length - 1]?.close ?? 1);
  const shown = useRef<{ candles: Candle[]; markers: ChartMarker[]; key: string } | null>(null);
  const tick = useRef(false);   // the last data change was a live tick on the newest candle

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    // live tick: only the newest candle changed (or one was added) -> update that candle instead of rebuilding the whole chart
    const prev = shown.current, n = candles.length, bar = (c: Candle) => ({ time: shift(c.time), open: c.open, high: c.high, low: c.low, close: c.close });
    const same = !!prev && prev.key === `${fitKey}|${timezone}|${digits}` && prev.markers === markers && n > 2 && prev.candles[0] === candles[0];
    shown.current = { candles, markers, key: `${fitKey}|${timezone}|${digits}` };
    tick.current = false;
    if (same && prev!.candles.length === n && prev!.candles[n - 2] === candles[n - 2]) { s.update(bar(candles[n - 1])); tick.current = true; return; }
    if (same && prev!.candles.length === n - 1 && prev!.candles[n - 2] === candles[n - 2]) { s.update(bar(candles[n - 1])); return; }
    s.applyOptions({ priceFormat: { type: 'price', precision: digits, minMove: 10 ** -digits } });   // small alt prices keep their decimals
    s.setData(candles.map(bar));
    const m: SeriesMarker<UTCTimestamp>[] = markers
      .map((x) => ({ time: shift(x.time), position: x.position === 'above' ? 'aboveBar' as const : 'belowBar' as const, shape: x.shape, color: box.current ? (getComputedStyle(box.current).getPropertyValue('--ink').trim() || '#1b2433') : '#1b2433', text: x.text }))
      .sort((a, b) => a.time - b.time);
    s.setMarkers(m);
    if (!position && fitKey !== lastFit.current) {
      // open on the latest candles (zoomed in); older history stays a swipe away
      if (initialBars && candles.length > initialBars) chart.current?.timeScale().setVisibleLogicalRange({ from: candles.length - initialBars, to: candles.length + 4 });
      else chart.current?.timeScale().fitContent();
      lastFit.current = fitKey;
    }
    if (fitKey !== lastKey.current) { lastKey.current = fitKey; try { chart.current?.clearCrosshairPosition(); } catch { /* chart gone */ } }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [candles, markers, timezone, fitKey]);

  useEffect(() => {
    const s = series.current;
    if (!s) return;
    lines.current.forEach((l) => s.removePriceLine(l));
    lines.current = zones.flatMap((z) => [
      s.createPriceLine({ price: z.high, color: z.kind === 'resistance' ? '#c2410c' : '#a87a1f', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true, title: z.kind === 'resistance' ? 'R' : z.kind === 'support' ? 'S' : 'Z' }),
      s.createPriceLine({ price: z.low, color: z.kind === 'resistance' ? '#c2410c' : '#a87a1f', lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: '' }),
    ]);
  }, [zones]);

  // signal levels (Radar): labelled price lines
  const lvLines = useRef<IPriceLine[]>([]);
  useEffect(() => {
    const s = series.current; if (!s) return;
    lvLines.current.forEach((l) => { try { s.removePriceLine(l); } catch { /* gone */ } });
    lvLines.current = (levels ?? []).filter((l) => Number.isFinite(l.price) && l.price > 0).map((l) => s.createPriceLine({ price: l.price, color: l.color, lineWidth: l.width ?? 1, lineStyle: l.dashed ? LineStyle.Dashed : LineStyle.Solid, axisLabelVisible: true, title: l.title }));
    // keep every signal line in view (the price scale widens to them)
    const ps = (levels ?? []).map((l) => l.price).filter((v) => Number.isFinite(v) && v > 0);
    s.applyOptions({ autoscaleInfoProvider: ps.length ? (orig: () => { priceRange: { minValue: number; maxValue: number } } | null) => {
      const r = orig(); if (!r) return r;
      return { ...r, priceRange: { minValue: Math.min(r.priceRange.minValue, ...ps), maxValue: Math.max(r.priceRange.maxValue, ...ps) } };
    } : undefined });
  }, [levels]);

  const showLiveLine = !position || position.exit == null;
  useEffect(() => {
    series.current?.applyOptions({ priceLineVisible: showLiveLine });
  }, [showLiveLine]);

  useEffect(() => {
    const c = chart.current, s = series.current;
    if (!c || !s || !position || !candles.length) return;
    if (![position.entryPrice, position.stopLoss, position.takeProfit].every((value) => Number.isFinite(value) && value > 0)) { c.timeScale().fitContent(); return; }
    const indexAt = (time: number) => {
      let index = candles.findIndex((bar) => bar.time >= time);
      if (index < 0) index = candles.length - 1;
      if (index > 0 && candles[index].time > time) index--;
      return index;
    };
    const entryIndex = indexAt(position.entry);
    // open trade: entry / SL / TP boxes run up to the newest candle (and a little past it) until one is hit
    const exitIndex = position.exit == null ? candles.length - 1 + 3 : indexAt(position.exit);
    const overlay = new TradePositionOverlay(position, entryIndex, exitIndex);
    s.attachPrimitive(overlay);
    focus.current = () => {
      const span = Math.min(100, Math.max(55, exitIndex - entryIndex + 24));
      c.priceScale('right').applyOptions({ autoScale: true });
      c.timeScale().setVisibleLogicalRange({ from: entryIndex - 16, to: entryIndex + span - 16 });
    };
    // focus once per trade / timeframe; live candle updates keep the view where the person left it
    if (lastFit.current !== fitKey) { focus.current(); lastFit.current = fitKey; }
    return () => { s.detachPrimitive(overlay); };
  }, [position, candles, fitKey]);

  /* ---- indicators: volume, EMA 20/50/200, RSI 14 (bottom band) ---- */
  const [ind, setInd] = useState<Ind>(() => (typeof window !== 'undefined' ? loadInd() : IND0));
  const [menu, setMenu] = useState(false);
  // each indicator keeps its series; `fill` gives it the newest data (one point on a live tick, all points otherwise)
  const indSeries = useRef<Array<{ s: ISeriesApi<any>; fill: (last: boolean) => void }>>([]);
  const toggleInd = (k: keyof Ind) => setInd((cur) => { const n = { ...cur, [k]: !cur[k] }; try { localStorage.setItem('chart-ind', JSON.stringify(n)); } catch { /* storage off */ } return n; });
  const hasVolData = candles.some((k) => (k.volume ?? 0) > 0), hasData = candles.length > 0;
  useEffect(() => {
    const c = chart.current, s = series.current; if (!c || !s) return;
    const hasVol = tools && ind.vol && hasVolData, rsiOn = tools && ind.rsi;
    s.priceScale().applyOptions({ scaleMargins: { top: 0.12, bottom: rsiOn ? 0.4 : hasVol ? 0.26 : 0.14 } });   // the bottom 10% stays clear for the view toolbar
    if (!tools || !hasData) return;
    const ink = (box.current && getComputedStyle(box.current).getPropertyValue('--ink').trim()) || '#1b2433';
    const mute = (box.current && getComputedStyle(box.current).getPropertyValue('--mute').trim()) || '#8a94a6';
    const made: typeof indSeries.current = [];
    const add = (x: ISeriesApi<any>, points: () => any[]) => {
      const fill = (last: boolean) => { const p = points(); if (last && p.length) x.update(p[p.length - 1]); else x.setData(p); };
      fill(false); made.push({ s: x, fill });
    };
    const T = () => candlesRef.current.map((k) => shift(k.time)), closes = () => candlesRef.current.map((k) => k.close);
    if (hasVol) {
      const v = c.addHistogramSeries({ priceScaleId: 'vol', priceFormat: { type: 'volume' }, priceLineVisible: false, lastValueVisible: false });
      v.priceScale().applyOptions({ scaleMargins: { top: rsiOn ? 0.5 : 0.76, bottom: rsiOn ? 0.38 : 0.11 } });
      add(v, () => candlesRef.current.map((k) => ({ time: shift(k.time), value: k.volume ?? 0, color: k.close >= k.open ? 'rgba(41, 98, 255, .28)' : 'rgba(242, 54, 69, .28)' })));
    }
    for (const [key, n, color, width, style] of [['e20', 20, ink, 1, LineStyle.Solid], ['e50', 50, mute, 1, LineStyle.Dashed], ['e200', 200, ink, 2, LineStyle.Solid]] as const) {
      if (!ind[key]) continue;
      const l = c.addLineSeries({ color, lineWidth: width, lineStyle: style, priceLineVisible: false, lastValueVisible: false, crosshairMarkerVisible: false, autoscaleInfoProvider: () => null });
      add(l, () => {
        const e = emaOf(closes(), n), t = T();
        // an EMA needs warm-up: drawn only after 2.5 x its length when the history allows it (EMA 200: from candle 500), so the visible part is settled
        const from = e.length > 3 * n ? Math.round(2.5 * n) : Math.min(n, e.length - 1);
        return e.map((value, i) => ({ time: t[i], value })).slice(from);
      });
    }
    if (rsiOn) {
      const l = c.addLineSeries({ priceScaleId: 'rsi', color: ink, lineWidth: 1, priceLineVisible: false, lastValueVisible: true, crosshairMarkerVisible: false, priceFormat: { type: 'price', precision: 1, minMove: 0.1 },
        autoscaleInfoProvider: () => ({ priceRange: { minValue: 0, maxValue: 100 } }) });
      l.priceScale().applyOptions({ scaleMargins: { top: 0.66, bottom: 0.12 } });
      for (const p of [70, 30]) l.createPriceLine({ price: p, color: mute, lineWidth: 1, lineStyle: LineStyle.Dotted, axisLabelVisible: false, title: '' });
      add(l, () => { const t = T(); return rsiOf(closes()).flatMap((value, i) => (value == null ? [] : [{ time: t[i], value }])); });
    }
    indSeries.current = made;
    return () => { indSeries.current = []; for (const x of made) { try { c.removeSeries(x.s); } catch { /* chart gone */ } } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ind, tools, hasVolData, hasData, timezone]);
  useEffect(() => { for (const x of indSeries.current) { try { x.fill(tick.current); } catch { x.fill(false); } } }, [candles]);

  // touch: no crosshair left behind after a tap or a swipe (TradingView's app shows it only while a finger holds the chart)
  useEffect(() => {
    const el = box.current, c = chart.current; if (!el || !c || !tools) return;
    const off = (e: PointerEvent) => { if (e.pointerType !== 'mouse') window.setTimeout(() => { try { c.clearCrosshairPosition(); } catch { /* chart gone */ } }, 0); };
    el.addEventListener('pointerup', off); el.addEventListener('pointercancel', off);
    return () => { el.removeEventListener('pointerup', off); el.removeEventListener('pointercancel', off); };
  }, [tools]);

  const autoScale = () => { chart.current?.priceScale('right').applyOptions({ autoScale: true }); };

  /* ---- full screen (inside a sheet too: the sheet's transform is switched off while full, see CSS) ---- */
  const [full, setFull] = useState(false);
  useEffect(() => {
    const el = box.current?.closest('.chartbox'); if (!el) return;
    el.classList.toggle('chart-full', full);
    window.setTimeout(() => { try { chart.current?.clearCrosshairPosition(); } catch { /* chart gone */ } }, 60);   // the chart resizes: no stale crosshair
    if (!full) return;
    const prevOverflow = document.documentElement.style.overflow; document.documentElement.style.overflow = 'hidden';   // the page behind does not scroll
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); setFull(false); } };
    window.addEventListener('keydown', esc, true);
    return () => { window.removeEventListener('keydown', esc, true); el.classList.remove('chart-full'); document.documentElement.style.overflow = prevOverflow; };
  }, [full]);

  /* ---- drawing tools ----
   * Like TradingView: tap a drawing to select it (handles appear), then drag a handle or the drawing itself straight away.
   * Long press also picks a drawing up. Tap empty chart to finish. Everything is painted by one canvas primitive. */
  const [mode, setMode] = useState<Tool>('');
  const [anchor, setAnchor] = useState<[number, number] | null>(null);
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState<{ kind: Kind; i: number } | null>(null);
  const [grab, setGrab] = useState(false);
  const store = drawKey;
  const [draw, setDraw] = useState<Drawings>(() => (store && typeof window !== 'undefined' ? loadDraw(store) : { ...EMPTY }));
  useEffect(() => { if (store) { setDraw(loadDraw(store)); setSel(null); } }, [store]);
  // while a drawing is being dragged drawRef holds the moving copy: a re-render (live candles, state) must not reset it,
  // or the release would save the old position (drawings jumped back / looked lost after reopening the site)
  const dragging = useRef(false);
  const drawRef = useRef(draw); if (!dragging.current) drawRef.current = draw;
  const selRef = useRef(sel); selRef.current = sel;
  const modeRef = useRef(mode); modeRef.current = mode;
  const anchorRef = useRef(anchor); anchorRef.current = anchor;
  const update = (d: Drawings) => { drawRef.current = d; setDraw(d); if (store) saveDraw(store, d); };
  const css = (k: string, d: string) => (box.current ? getComputedStyle(box.current).getPropertyValue(k).trim() : '') || d;
  // bar grid of the current timeframe: points snap to it so drawings sit on real candles
  const barMs = () => { const cs = candlesRef.current, n = cs.length; if (n < 2) return 60_000; const g: number[] = []; for (let i = Math.max(1, n - 50); i < n; i++) g.push(cs[i].time - cs[i - 1].time); g.sort((a, b) => a - b); return g[g.length >> 1] || 60_000; };
  /** logical bar index of a real time (before the first / past the newest candle: extrapolated on the bar grid) */
  const logicalOf = (ms: number) => {
    const cs = candlesRef.current, n = cs.length; if (!n) return null;
    const b = barMs();
    // fractional: a drawing made on another timeframe sits at its exact time, between candles if needed
    if (ms >= cs[n - 1].time) return n - 1 + (ms - cs[n - 1].time) / b;
    if (ms <= cs[0].time) return (ms - cs[0].time) / b;
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (cs[mid].time <= ms) lo = mid; else hi = mid; }
    return lo + (ms - cs[lo].time) / Math.max(1, cs[hi].time - cs[lo].time);
  };
  const xOf = (ms: number) => { const lg = logicalOf(ms); return lg == null ? null : chart.current?.timeScale().logicalToCoordinate(lg as Logical) ?? null; };
  const atrNow = () => { const cs = candlesRef.current, n = cs.length; let a = 0, k = 0; for (let i = Math.max(1, n - 14); i < n; i++) { a += Math.max(cs[i].high - cs[i].low, Math.abs(cs[i].high - cs[i - 1].close), Math.abs(cs[i].low - cs[i - 1].close)); k++; } return k ? a / k : 0; };
  // a point of the chart (px) -> real time (ms) and price
  /** real time of a logical bar index: the exact inverse of logicalOf, before the first and past the newest candle too */
  const timeOf = (lg: number) => {
    const cs = candlesRef.current, last = cs.length - 1, b = barMs();
    if (lg >= last) return cs[last].time + (lg - last) * b;
    if (lg <= 0) return cs[0].time + lg * b;
    const i = Math.floor(lg); return cs[i].time + (lg - i) * (cs[i + 1].time - cs[i].time);
  };
  const barAt = (x: number) => { const lg = chart.current?.timeScale().coordinateToLogical(x); return lg == null || !candlesRef.current.length ? null : Math.round(lg); };
  const timeAt = (x: number) => { const i = barAt(x); return i == null ? null : timeOf(i); };
  const priceAt = (y: number) => { const v = series.current?.coordinateToPrice(y); return v == null ? null : Number(v); };
  // zone boxes (Radar OB): painted under the candles, newest boxes read on every frame
  const boxesRef = useRef<ChartBox[]>(boxes ?? []); boxesRef.current = boxes ?? [];
  const boxPrim = useRef<BoxesPrimitive | null>(null);
  useEffect(() => {
    const s = series.current; if (!s) return;
    const p = new BoxesPrimitive(() => ({ boxes: boxesRef.current, xOf }));
    s.attachPrimitive(p); boxPrim.current = p;
    return () => { try { s.detachPrimitive(p); } catch { /* chart gone */ } boxPrim.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => { boxPrim.current?.update(); }, [boxes, candles, timezone]);
  // the primitive paints every drawing and reads the newest state on every frame
  // while a line / box / fib is being placed: its first point, and the shape following the finger or the mouse
  const ghost = useRef<{ a: [number, number]; b: [number, number] } | null>(null);
  const prim = useRef<DrawingsPrimitive | null>(null);
  useEffect(() => {
    const s = series.current; if (!s || !store) return;
    const p = new DrawingsPrimitive(() => { const g = ghost.current, pv = g && withSeg(drawRef.current, modeRef.current, [...g.a, ...g.b]); return ({ d: pv ? pv.d : drawRef.current, dot: g ? null : anchorRef.current, xOf, barMs: barMs(), ink: css('--ink', '#000000'), surface: css('--surface', '#ffffff'), digits: digitsOf(candlesRef.current[candlesRef.current.length - 1]?.close ?? 1), sel: pv ? { kind: pv.kind, i: pv.i } : selRef.current, width: chart.current?.timeScale().width() ?? 0 }); });
    s.attachPrimitive(p); prim.current = p;
    return () => { try { s.detachPrimitive(p); } catch { /* chart gone */ } prim.current = null; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);
  useEffect(() => { if (!mode) ghost.current = null; prim.current?.update(); }, [draw, sel, candles, timezone, mode, anchor]);

  /** the drawing under a point. end = which handle (-1 = the whole drawing). Touch gets a bigger reach than a mouse. */
  function hitTest(px: number, py: number): Hit | null {
    const s = series.current, d0 = drawRef.current; if (!s) return null;
    if (px > (chart.current?.timeScale().width() ?? Infinity)) return null;   // the price axis stays free for stretching
    const R = typeof window !== 'undefined' && window.matchMedia?.('(pointer: coarse)').matches ? 22 : 12, RH = R + 6;
    const X = (ms: number) => xOf(ms), Y = (pr: number) => s.priceToCoordinate(pr), cur = selRef.current;
    let best: (Hit & { d: number }) | null = null;
    // the selected drawing wins ties, so its handles are easy to grab even where drawings overlap
    const take = (d: number, kind: Kind, i: number, end: number, lim = R) => { const dd = cur && cur.kind === kind && cur.i === i ? d - 6 : d; if (d <= lim && dd < (best?.d ?? Infinity)) best = { d: dd, kind, i, end }; };
    const segDist = (x1: number, y1: number, x2: number, y2: number) => { const dx = x2 - x1, dy = y2 - y1, L = dx * dx + dy * dy || 1, u = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / L)); return Math.hypot(px - (x1 + u * dx), py - (y1 + u * dy)); };
    d0.h.forEach((pr, i) => { const y = Y(pr); if (y != null) take(Math.abs(y - py), 'h', i, -1); });
    for (const kind of ['t', 'f'] as const) (kind === 't' ? d0.t : d0.f).forEach(([a, pa, b, pb], i) => {
      const x1 = X(a), y1 = Y(pa), x2 = X(b), y2 = Y(pb); if (x1 == null || x2 == null || y1 == null || y2 == null) return;
      const e1 = Math.hypot(px - x1, py - y1), e2 = Math.hypot(px - x2, py - y2);
      take(e1 - 4, kind, i, 0, RH); take(e2 - 4, kind, i, 1, RH);
      if (kind === 't') take(segDist(x1, y1, x2, y2), 't', i, -1);
      else { const L = Math.min(x1, x2), Rr = Math.max(x1, x2, L + 40); if (px >= L && px <= Rr) for (const lv of FIB) { const y = Y(fibPrice(pa, pb, lv)); if (y != null) take(Math.abs(y - py), 'f', i, -1); } }
    });
    d0.r.forEach(([a, pa, b, pb], i) => {
      const x1 = X(a), y1 = Y(pa), x2 = X(b), y2 = Y(pb); if (x1 == null || x2 == null || y1 == null || y2 == null) return;
      ([[x1, y1], [x2, y2], [x1, y2], [x2, y1]] as const).forEach(([x, y], k) => take(Math.hypot(px - x, py - y) - 4, 'r', i, k, RH));
      if (px >= Math.min(x1, x2) - 4 && px <= Math.max(x1, x2) + 4 && py >= Math.min(y1, y2) - 4 && py <= Math.max(y1, y2) + 4) take(R - 2, 'r', i, -1);
    });
    d0.p.forEach(([tm, e, sl, tp, w], i) => {
      const x1 = X(tm), x2 = X(posEnd(tm, w, barMs())), ye = Y(e), ys = Y(sl), yt = Y(tp); if (x1 == null || x2 == null || ys == null || yt == null || ye == null) return;
      const W = Math.max(8, x2 - x1), xr = x1 + W, inX = px >= x1 - 6 && px <= xr + 6, inY = py >= Math.min(ys, yt) - 4 && py <= Math.max(ys, yt) + 4;
      take(Math.hypot(px - (x1 + W / 2), py - yt) - 4, 'p', i, 0, RH); take(Math.hypot(px - (x1 + W / 2), py - ys) - 4, 'p', i, 1, RH);
      take(Math.hypot(px - xr, py - ye) - 4, 'p', i, 2, RH); take(Math.hypot(px - x1, py - ye) - 4, 'p', i, 3, RH);
      if (inX) { take(Math.abs(yt - py), 'p', i, 0); take(Math.abs(ys - py), 'p', i, 1); }
      if (inX && inY) take(R - 2, 'p', i, -1);
    });
    return best;
  }
  /** the drawings with one handle (or the whole drawing) moved by dl candles and dp in price. Counted in candles, not in hours:
   *  over a gap (forex weekend) a drawing keeps its shape and its points stay on candles. */
  function moved(o: Drawings, g: Hit, dl: number, dp: number): Drawings {
    const d: Drawings = { t: o.t.map((q) => [...q] as T4), h: [...o.h], r: o.r.map((q) => [...q] as T4), f: o.f.map((q) => [...q] as T4), p: o.p.map((q) => [...q] as Drawings['p'][number]) };
    const T = (ms: number) => { const lg = dl ? logicalOf(ms) : null; return lg == null ? ms : timeOf(lg + dl); };
    if (g.kind === 'h') d.h[g.i] = o.h[g.i] + dp;
    else if (g.kind === 't' || g.kind === 'f') {
      const q = (g.kind === 't' ? d.t : d.f)[g.i], q0 = (g.kind === 't' ? o.t : o.f)[g.i];
      if (g.end !== 1) { q[0] = T(q0[0]); q[1] = q0[1] + dp; }
      if (g.end !== 0) { q[2] = T(q0[2]); q[3] = q0[3] + dp; }
    } else if (g.kind === 'r') {
      const q = d.r[g.i], q0 = o.r[g.i];
      // corner k: 0 = (t1,p1), 1 = (t2,p2), 2 = (t1,p2), 3 = (t2,p1)
      if (g.end === 0 || g.end === 2 || g.end < 0) q[0] = T(q0[0]);
      if (g.end === 1 || g.end === 3 || g.end < 0) q[2] = T(q0[2]);
      if (g.end === 0 || g.end === 3 || g.end < 0) q[1] = q0[1] + dp;
      if (g.end === 1 || g.end === 2 || g.end < 0) q[3] = q0[3] + dp;
    } else {
      const q = d.p[g.i], q0 = o.p[g.i], long = q0[3] > q0[1], b = barMs(), end = posEnd(q0[0], q0[4], b);
      if (g.end === 0) q[3] = long ? Math.max(q0[3] + dp, q0[1] * 1.0001) : Math.min(q0[3] + dp, q0[1] * 0.9999);   // target stays on its side of the entry
      else if (g.end === 1) q[2] = long ? Math.min(q0[2] + dp, q0[1] * 0.9999) : Math.max(q0[2] + dp, q0[1] * 1.0001);
      else if (g.end === 2) q[4] = Math.max(3 * b, T(end) - q0[0]);
      else if (g.end === 3) {   // left handle: the entry point moves, stop / target / right edge stay
        const lo = Math.min(q0[2], q0[3]), hi = Math.max(q0[2], q0[3]);
        q[0] = Math.min(T(q0[0]), end - 3 * b); q[4] = end - q[0]; q[1] = Math.min(hi * 0.9999, Math.max(lo * 1.0001, q0[1] + dp));
      } else { q[0] = T(q0[0]); q[4] = T(end) - q[0]; q[1] = q0[1] + dp; q[2] = q0[2] + dp; q[3] = q0[3] + dp; }
    }
    return d;
  }
  const withSeg = (d: Drawings, m: Tool, seg: T4): { d: Drawings; kind: Kind; i: number } =>
    (m === 'trend' ? { d: { ...d, t: [...d.t, seg] }, kind: 't', i: d.t.length } : m === 'rect' ? { d: { ...d, r: [...d.r, seg] }, kind: 'r', i: d.r.length } : { d: { ...d, f: [...d.f, seg] }, kind: 'f', i: d.f.length });
  // a tap while a tool is active: place the drawing, then select it so it can be adjusted right away
  function placeAt(x: number, y: number, tries = 0): void {
    const t = timeAt(x), pr = priceAt(y);
    // right after the chart changes it can answer null for a frame: try again on the next frames
    if (t == null || pr == null) { if (tries < 4) requestAnimationFrame(() => placeAt(x, y, tries + 1)); return; }
    const d = drawRef.current, m = modeRef.current, a = anchorRef.current;
    const done = (nd: Drawings, kind: Kind, i: number) => { update(nd); setMode(''); setAnchor(null); ghost.current = null; setOpen(false); setSel({ kind, i }); };   // tool column folds away, the new drawing is ready to adjust
    if (m === 'hline') return done({ ...d, h: [...d.h, pr] }, 'h', d.h.length);
    if (m === 'long' || m === 'short') {
      // starts like TradingView's tool: stop 1.5 ATR away, target 2R, 24 bars wide; drag the handles to adjust
      const dist = Math.max(atrNow() * 1.5, pr * 0.002), sd = m === 'long' ? 1 : -1;
      return done({ ...d, p: [...d.p, [t, pr, pr - sd * dist, pr + sd * 2 * dist, 24 * barMs()]] }, 'p', d.p.length);
    }
    if (m === 'trend' || m === 'rect' || m === 'fib') {
      if (!a) { setAnchor([t, pr]); return; }
      if (t === a[0] && Math.abs((series.current?.priceToCoordinate(pr) ?? 0) - (series.current?.priceToCoordinate(a[1]) ?? 0)) < 6) return;   // the same spot twice: still waiting for the second point
      const { d: nd, kind, i } = withSeg(d, m, [a[0], a[1], t, pr]);
      return done(nd, kind, i);
    }
    if (m === 'erase') { const h = hitTest(x, y); if (h) removeOne(h); }
  }
  /** a line / box / fib drawn by dragging */
  function placeSeg(a: [number, number], b: [number, number]) {
    const { d, kind, i } = withSeg(drawRef.current, modeRef.current, [...a, ...b]);
    ghost.current = null; update(d); setMode(''); setAnchor(null); setOpen(false); setSel({ kind, i });
  }
  function removeOne(h: { kind: Kind; i: number }) {
    const d = drawRef.current, drop = <T,>(a: T[]) => a.filter((_, i) => i !== h.i);
    update({ h: h.kind === 'h' ? drop(d.h) : d.h, t: h.kind === 't' ? drop(d.t) : d.t, r: h.kind === 'r' ? drop(d.r) : d.r, f: h.kind === 'f' ? drop(d.f) : d.f, p: h.kind === 'p' ? drop(d.p) : d.p });
    setSel(null);
  }
  // pointer handling on the chart: taps (place / select), drags of drawings. The chart's own pan is stopped while a drawing is held.
  useEffect(() => {
    const el = box.current, c = chart.current; if (!el || !c || !store) return;
    const at = (e: { clientX: number; clientY: number }) => { const r = el.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; };
    let start: { x: number; y: number; t: number; id: number } | null = null;
    let drag: (Hit & { x0: number; y0: number; l0: number; p0: number; id: number; orig: Drawings; live: boolean }) | null = null;
    let pull: { id: number; a: [number, number]; from: [number, number]; live: boolean } | null = null;   // drawing by dragging: press, pull, release
    const fingers = new Set<number>();
    const two = () => modeRef.current === 'trend' || modeRef.current === 'rect' || modeRef.current === 'fib';
    const inPane = (x: number, y: number) => x <= c.timeScale().width() && y <= el.clientHeight - c.timeScale().height();
    const lock = (on: boolean) => c.applyOptions({ handleScroll: !on, handleScale: !on });
    const hold = (e: PointerEvent) => { lock(true); try { el.setPointerCapture(e.pointerId); } catch { /* pointer gone */ } };
    const begin = (h: Hit, x: number, y: number, e: PointerEvent) => {
      const l0 = barAt(x), p0 = priceAt(y); if (l0 == null || p0 == null) return;
      drag = { ...h, x0: x, y0: y, l0, p0, id: e.pointerId, orig: JSON.parse(JSON.stringify(drawRef.current)), live: false };
      dragging.current = true; hold(e);
      setSel({ kind: h.kind, i: h.i }); setGrab(true);
    };
    /** end a drag; keep = false puts the drawing back where it was */
    const drop = (keep: boolean) => {
      if (!drag) return;
      const fin = keep && drag.live ? drawRef.current : drag.orig, changed = keep && drag.live;
      drag = null; lock(false); dragging.current = false; drawRef.current = fin; setGrab(false);
      if (changed) update(fin); else prim.current?.update();
    };
    const dropPull = () => { if (!pull) return; pull = null; ghost.current = null; lock(false); prim.current?.update(); };
    const down = (e: PointerEvent) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.pointerType !== 'mouse') fingers.add(e.pointerId);
      // a second finger is a pinch: never a tap, and a drawing being dragged goes back to its place
      if (fingers.size > 1) { start = null; drop(false); dropPull(); return; }
      const [x, y] = at(e); if (!inPane(x, y)) { start = null; return; }
      start = { x, y, t: Date.now(), id: e.pointerId };
      if (modeRef.current) {
        const t = timeAt(x), pr = priceAt(y);
        if (two() && t != null && pr != null) { pull = { id: e.pointerId, a: anchorRef.current ?? [t, pr], from: [x, y], live: false }; hold(e); e.stopPropagation(); }
        return;
      }
      const h = hitTest(x, y); if (!h) return;
      const cur = selRef.current;
      // the selected drawing (or any drawing with a mouse) moves at once. On touch an unselected drawing is tapped first to select it
      // (no long-press pick-up: a long press shows the crosshair, like TradingView)
      if ((cur && cur.kind === h.kind && cur.i === h.i) || e.pointerType === 'mouse') { begin(h, x, y, e); e.stopPropagation(); }
    };
    const move = (e: PointerEvent) => {
      const [x, y] = at(e), slack = e.pointerType === 'mouse' ? 3 : 7;   // a shaky tap does not move anything
      if (pull) {
        if (e.pointerId !== pull.id) return;
        e.stopPropagation(); e.preventDefault();
        if (!pull.live && Math.hypot(x - pull.from[0], y - pull.from[1]) <= slack) return;
        const t = timeAt(x), pr = priceAt(y); if (t == null || pr == null) return;
        pull.live = true; ghost.current = { a: pull.a, b: [t, pr] }; prim.current?.update();
        return;
      }
      if (!drag) {
        // mouse: the line follows the cursor between the first and the second click
        if (e.pointerType === 'mouse' && two() && anchorRef.current && inPane(x, y)) { const t = timeAt(x), pr = priceAt(y); if (t != null && pr != null) { ghost.current = { a: anchorRef.current, b: [t, pr] }; prim.current?.update(); } }
        return;
      }
      if (e.pointerId !== drag.id) return;
      e.stopPropagation(); e.preventDefault();
      if (!drag.live && Math.hypot(x - drag.x0, y - drag.y0) <= slack) return;
      const l1 = barAt(x), p1 = priceAt(y); if (l1 == null || p1 == null) return;
      drag.live = true;
      drawRef.current = moved(drag.orig, drag, l1 - drag.l0, p1 - drag.p0);
      prim.current?.update();   // repaint only; React state is set once on release
    };
    const up = (e: PointerEvent) => {
      const gone = e.type === 'pointercancel';   // the browser took the gesture over: not a tap
      fingers.delete(e.pointerId);
      const s0 = start; if (s0?.id === e.pointerId) start = null;
      if (drag) { if (e.pointerId === drag.id) { e.stopPropagation(); drop(true); } return; }
      const [x, y] = at(e);
      if (pull) {
        if (e.pointerId !== pull.id) return;
        e.stopPropagation();
        const { a, live } = pull, b = ghost.current?.b;
        dropPull();
        if (gone) return;
        if (live && b) { anchorRef.current = a; const [bx, by] = [Math.min(x, c.timeScale().width()), y]; const t = timeAt(bx), pr = priceAt(by); placeSeg(a, t != null && pr != null ? [t, pr] : b); return; }
        placeAt(x, y); return;
      }
      if (gone || !s0 || s0.id !== e.pointerId || fingers.size) return;
      if (Math.hypot(x - s0.x, y - s0.y) > 8 || Date.now() - s0.t > 700) return;              // a swipe or a hold, not a tap
      if (!inPane(x, y)) return;   // price / time axis
      if (modeRef.current) { placeAt(x, y); return; }
      const h = hitTest(x, y); setSel(h ? { kind: h.kind, i: h.i } : null);
    };
    // the chart listens to mouse / touch events: stop them while a drawing is held so it does not pan
    const block = (e: Event) => { if (drag || pull) { e.stopPropagation(); if (e.cancelable) e.preventDefault(); } };
    el.addEventListener('pointerdown', down, true); el.addEventListener('pointermove', move, true); el.addEventListener('pointerup', up, true); el.addEventListener('pointercancel', up, true);
    for (const k of ['mousedown', 'mousemove', 'touchstart', 'touchmove']) el.addEventListener(k, block, { capture: true, passive: false });
    return () => {
      if (drag) { lock(false); dragging.current = false; if (store) saveDraw(store, drawRef.current); } dropPull();
      el.removeEventListener('pointerdown', down, true); el.removeEventListener('pointermove', move, true); el.removeEventListener('pointerup', up, true); el.removeEventListener('pointercancel', up, true);
      for (const k of ['mousedown', 'mousemove', 'touchstart', 'touchmove']) el.removeEventListener(k, block, { capture: true } as EventListenerOptions);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [store]);
  // the tool was put away (drawing placed): no crosshair left at the spot of the button on touch screens
  useEffect(() => {
    if (mode || !window.matchMedia?.('(pointer: coarse)').matches) return;
    const id = window.setTimeout(() => { try { chart.current?.clearCrosshairPosition(); } catch { /* chart gone */ } }, 120);
    return () => window.clearTimeout(id);
  }, [mode]);
  const pick = (m: Tool) => { ghost.current = null; setAnchor(null); setSel(null); setMode((cur) => (cur === m ? '' : m)); };
  const count = draw.t.length + draw.h.length + draw.r.length + draw.f.length + draw.p.length;
  const hint = grab ? '' : mode === 'trend' || mode === 'rect' || mode === 'fib' ? (anchor ? 'Ketuk titik kedua' : 'Tarik di chart, atau ketuk titik pertama')
    : mode === 'hline' ? 'Ketuk harga untuk garis' : mode === 'long' || mode === 'short' ? 'Ketuk harga entry' : mode === 'erase' ? 'Ketuk gambar yang mau dihapus' : '';

  const icon = (d: string) => <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={d} /></svg>;
  const TOOLS: Array<[Tool, string, string]> = [
    ['trend', 'Garis tren', 'M5 19L19 5M4 20h2v-2H4zM18 6h2V4h-2z'],
    ['hline', 'Garis horizontal', 'M3 12h18'],
    ['rect', 'Kotak', 'M4 6h16v12H4z'],
    ['fib', 'Fibonacci retracement', 'M4 5h16M4 9.5h16M4 13h16M4 19h16'],
    ['long', 'Posisi long', 'M4 13h16M8 21V5M5 8l3-3 3 3'],
    ['short', 'Posisi short', 'M4 11h16M8 3v16M5 16l3 3 3-3'],
    ['erase', 'Hapus satu gambar', 'M16 4l4 4-10 10H6l-2-2L16 4zM6 18h14'],
  ];

  // crosshair info (owner, 22 Dec 2026: "bukan OHLC tapi % dan $"): what the position is worth at the price under the crosshair;
  // without a position, the distance from the current price. Only while the crosshair shows; written to the DOM (no re-render).
  const lgRef = useRef<HTMLDivElement>(null);
  const hoverY = useRef<number | null>(null);
  const info = useRef({ position, unit }); info.current = { position, unit };
  const paintInfo = () => {
    const el = lgRef.current, cs = candlesRef.current; if (!el) return;
    const at = hoverY.current == null ? null : priceAt(hoverY.current), last = cs[cs.length - 1]?.close;
    if (at == null || !last) { el.style.display = 'none'; return; }
    const { position: pos, unit: u } = info.current, from = pos ? pos.entryPrice : last, dir = pos?.side === 'short' ? -1 : 1, d = digitsOf(last);
    const diff = (at - from) * dir, sign = diff >= 0 ? '+' : '−', num = (v: number, n: number) => Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: n, maximumFractionDigits: n });
    const usd = pos ? (u ? `${sign}$${num(diff * u, 2)}` : '') : `${sign}$${num(diff, d)}`;
    el.className = `cv-info ${diff >= 0 ? 'up' : 'dn'}`; el.style.display = 'flex';
    el.innerHTML = `<span>${num(at, d)}</span>${usd ? `<b>${usd}</b>` : ''}<b>${sign}${num((diff / from) * 100, 2)}%</b><i>${pos ? 'dari entry' : 'dari harga sekarang'}</i>`;
  };
  useEffect(() => {
    const c = chart.current; if (!c || !tools) return;
    const onMove = (p: { point?: { x: number; y: number } }) => { hoverY.current = p.point && p.point.x >= 0 && p.point.x <= c.timeScale().width() ? p.point.y : null; paintInfo(); };
    c.subscribeCrosshairMove(onMove as never);
    return () => { try { c.unsubscribeCrosshairMove(onMove as never); } catch { /* chart gone */ } };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tools]);
  useEffect(() => { paintInfo(); }, [candles, position, unit]);

  // candle countdown (owner, 12 Dec 2026): in the empty corner under the price axis, next to the time axis, so it never
  // covers a candle or follows the price around; text only, written to the DOM once a second (no chart re-render)
  const cdRef = useRef<HTMLDivElement>(null);
  const cdMs = (() => { const m = /^(\d+)([mhd])$/.exec(tf?.value ?? ''); return m ? Number(m[1]) * ({ m: 60_000, h: 3_600_000, d: 86_400_000 } as const)[m[2] as 'm' | 'h' | 'd'] : 0; })();
  useEffect(() => {
    const el = cdRef.current;
    if (!el || !cdMs) return;
    const p2 = (n: number) => String(n).padStart(2, '0');
    const tick = () => {
      const c = chart.current;
      if (!c) return;
      const w = c.priceScale('right').width(), h = c.timeScale().height();
      if (!w || !h) { el.style.display = 'none'; return; }
      const now = Date.now(), end = Math.ceil((now + 1) / cdMs) * cdMs;   // Binance bars are aligned to UTC
      let r = Math.max(0, Math.floor((end - now) / 1000));
      const hh = Math.floor(r / 3600); r -= hh * 3600; const mm = Math.floor(r / 60), ss = r - mm * 60;
      el.textContent = hh ? `${hh}:${p2(mm)}:${p2(ss)}` : `${p2(mm)}:${p2(ss)}`;
      el.style.width = `${w}px`; el.style.height = `${h}px`; el.style.display = 'flex';
    };
    tick();
    const id = window.setInterval(tick, 1000);
    return () => window.clearInterval(id);
  }, [cdMs]);

  return <>
    {/* touch-action none: the browser never takes a drag on the chart for page / sheet scrolling (that cancelled drags on iPhone) */}
    <div ref={box} style={{ position: 'absolute', inset: 0, touchAction: tools ? 'none' : undefined }} />
    {tools ? <div ref={lgRef} className="cv-info" style={{ display: 'none' }} aria-hidden /> : null}
    {cdMs ? <div ref={cdRef} className="cv-countdown" style={{ display: 'none' }} role="timer" aria-label="Sisa waktu candle" /> : null}
    {full && tf ? <div className="cv-tf" role="group" aria-label="Timeframe">{tf.options.map(([v, label]) => <button key={v} type="button" className={tf.value === v ? 'on' : ''} aria-pressed={tf.value === v} onClick={() => tf.onChange(v)}>{label}</button>)}</div> : null}
    {store ? <div className="draw-tools" role="toolbar" aria-label="Alat gambar">
      <button type="button" className={open ? 'on' : ''} aria-label={open ? 'Tutup alat gambar' : 'Buka alat gambar'} aria-expanded={open} title="Alat gambar" onClick={() => { setOpen((o) => !o); setAnchor(null); setMode(''); }}>
        {icon('M4 20l4-1 11-11-3-3L5 16l-1 4zM14 6l3 3')}
      </button>
      {open ? <>
        {TOOLS.map(([k, label, d]) => <button key={k} type="button" className={mode === k ? 'on' : ''} aria-label={label} aria-pressed={mode === k} title={label} disabled={k === 'erase' && !count} onClick={() => pick(k)}>{icon(d)}</button>)}
        <button type="button" aria-label="Hapus semua gambar" title="Hapus semua gambar" disabled={!count} onClick={() => { if (window.confirm('Hapus semua gambar di chart ini?')) { update({ ...EMPTY }); setMode(''); setSel(null); } }}>{icon('M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13')}</button>
      </> : null}
    </div> : null}
    {store && sel && !mode ? <div className="draw-sel" role="toolbar" aria-label="Gambar terpilih">
      <span>{grab ? 'Geser…' : 'Geser untuk ubah'}</span>
      <button type="button" onClick={() => removeOne(sel)}>Hapus</button>
      <button type="button" onClick={() => setSel(null)}>Selesai</button>
    </div> : null}
    {tools ? <div className="cv-tools" role="toolbar" aria-label="Tampilan chart">
      {menu ? <div className="cv-menu" role="group" aria-label="Indikator">
        {([['vol', 'Volume'], ['e20', 'EMA 20'], ['e50', 'EMA 50 · putus-putus'], ['e200', 'EMA 200 · tebal'], ['rsi', 'RSI 14']] as const).map(([k, label]) =>
          <button key={k} type="button" role="switch" aria-checked={ind[k]} onClick={() => toggleInd(k)}><span className="cv-box" aria-hidden>{ind[k] ? icon('M5 12l5 5 9-10') : null}</span>{label}</button>)}
      </div> : null}
      <div className="cv-row">
        <button type="button" className={menu ? 'on' : ''} aria-label="Indikator" aria-expanded={menu} title="Indikator" onClick={() => setMenu((m) => !m)}><span className="cv-txt">ƒx</span></button>
        {position ? <button type="button" aria-label="Fokus entry trade" title="Fokus entry" onClick={() => focus.current()}>{icon('M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5M8 12h8M12 8v8')}</button> : null}
        <button type="button" aria-label="Tampilkan seluruh candle" title="Semua candle" onClick={() => { chart.current?.timeScale().fitContent(); autoScale(); }}>{icon('M4 5v14M20 5v14M8 9l-3 3 3 3M16 9l3 3-3 3M5 12h14')}</button>
        <button type="button" className={full ? 'on' : ''} aria-label={full ? 'Keluar layar penuh' : 'Layar penuh'} aria-pressed={full} title="Layar penuh" onClick={() => setFull((v) => !v)}>{icon(full ? 'M9 4v5H4M15 4v5h5M9 20v-5H4M15 20v-5h5' : 'M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5')}</button>
      </div>
    </div> : null}
    {hint ? <div className="draw-hint">{hint}</div> : null}
  </>;
}
