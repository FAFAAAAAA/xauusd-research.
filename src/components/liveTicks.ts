'use client';
/* Live Binance USDT-M prices in the browser (12 Dec 2026): one WebSocket to the public futures stream, shared by every
 * component. The radar list and the coin chart move each second instead of waiting for the 1-minute /api/radar poll.
 * The streams are public market data, so no key and no server hop. If the socket drops it reconnects; the REST polls
 * stay running as a fallback. */
import { useEffect, useRef, useState } from 'react';
import type { Candle } from '@/lib/core/types';
import { quarter } from '@/lib/core/radar-gauge';

// market streams moved to /market/ (the old /stream path still connects but sends nothing)
const WS = 'wss://fstream.binance.com/market/stream?streams=';

/** a self-healing combined stream; returns a stop function */
export function binanceStream(streams: string[], onMsg: (stream: string, data: any) => void): () => void {
  let ws: WebSocket | null = null, stopped = false, retry = 0, timer = 0;
  const open = () => {
    if (stopped || !streams.length) return;
    ws = new WebSocket(WS + streams.join('/'));
    ws.onopen = () => { retry = 0; };
    ws.onmessage = (e) => { try { const j = JSON.parse(e.data); if (j?.stream) onMsg(j.stream, j.data); } catch { /* bad frame */ } };
    ws.onclose = () => { if (!stopped) timer = window.setTimeout(open, Math.min(30_000, 1_000 * 2 ** retry++)); };
    ws.onerror = () => ws?.close();
  };
  // a phone puts the tab to sleep: close while hidden, reopen when visible
  const onVis = () => {
    if (document.visibilityState === 'visible') { if (!ws || ws.readyState > 1) { window.clearTimeout(timer); open(); } }
    else { window.clearTimeout(timer); const w = ws; ws = null; if (w) { w.onclose = null; w.close(); } }
  };
  document.addEventListener('visibilitychange', onVis);
  if (document.visibilityState === 'visible') open();
  return () => {
    stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', onVis);
    if (ws) { ws.onclose = null; ws.close(); }
  };
}

/** Shared module-level last-price cache so switching Kantor <-> Trade never resets live prices to stale REST data */
const LIVE_PX: Record<string, number> = {};
export function setLivePrice(sym: string, price: number) {
  if (sym && Number.isFinite(price) && price > 0) LIVE_PX[sym] = price;
}
export function getLivePrice(sym: string): number | null {
  const p = LIVE_PX[sym];
  return Number.isFinite(p) && p > 0 ? p : null;
}

/** high and low of the running 15-minute candle (starts at `t`) from the trades seen since the page opened */
const LIVE_RANGE: Record<string, { t: number; hi: number; lo: number }> = {};
export const getLiveRange = (sym: string) => LIVE_RANGE[sym] ?? null;
function noteTrade(sym: string, price: number, at: number) {
  const t = quarter(at), r = LIVE_RANGE[sym];
  if (!(t > 0) || (r && r.t > t)) return;
  if (r?.t === t) { r.hi = Math.max(r.hi, price); r.lo = Math.min(r.lo, price); } else LIVE_RANGE[sym] = { t, hi: price, lo: price };
}

/** last trade price of each symbol, refreshed up to 4 times a second (initialized immediately from shared LIVE_PX cache) */
export function useLivePrices(syms: string[]): Record<string, number> {
  const key = [...new Set(syms)].sort().join(',');
  const [px, setPx] = useState<Record<string, number>>(() => {
    const init: Record<string, number> = {};
    if (key) for (const s of key.split(',')) if (LIVE_PX[s] > 0) init[s] = LIVE_PX[s];
    return init;
  });
  useEffect(() => {
    if (!key) return;
    const list = key.split(',');
    const buf: Record<string, number> = {};
    for (const s of list) if (LIVE_PX[s] > 0) buf[s] = LIVE_PX[s];
    if (Object.keys(buf).length) setPx({ ...buf });
    let dirty = false;
    // aggTrade = every trade; futures miniTicker only pushes every 2 s, so a 1 s refresh would often show the same price
    const stop = binanceStream(list.map((s) => `${s.toLowerCase()}@aggTrade`), (_s, d) => {
      const c = Number(d?.p);
      if (d?.s && Number.isFinite(c) && c > 0) {
        LIVE_PX[d.s] = c;
        noteTrade(d.s, c, Number(d.T));
        buf[d.s] = c;
        dirty = true;
      }
    });
    const id = window.setInterval(() => { if (dirty) { dirty = false; setPx({ ...buf }); } }, 250);   // 4x a second: smooth without redrawing on every trade
    return () => { stop(); window.clearInterval(id); };
  }, [key]);
  return px;
}

/** the forming candle of one symbol and interval, live; onBar gets each update on the next frame */
export function useLiveKline(sym: string, iv: string, onBar: (c: Candle) => void, enabled = true) {
  const cb = useRef(onBar);
  cb.current = onBar;
  useEffect(() => {
    if (!enabled || !sym) return;
    const pending = new Map<number, Candle>();   // keyed by open time, so a candle's final tick is not lost when the next one starts
    let raf = 0;
    const flush = () => { raf = 0; for (const c of pending.values()) cb.current(c); pending.clear(); };
    const stop = binanceStream([`${sym.toLowerCase()}@kline_${iv}`], (_s, d) => {
      const k = d?.k; if (!k) return;
      pending.set(Number(k.t), { time: Number(k.t), open: Number(k.o), high: Number(k.h), low: Number(k.l), close: Number(k.c), volume: Number(k.v) });
      if (!raf) raf = window.requestAnimationFrame(flush);   // drawn on the next frame (Binance pushes the candle about every 250 ms)
    });
    return () => { stop(); window.cancelAnimationFrame(raf); };
  }, [sym, iv, enabled]);
}

/** the forming 15-minute candle of one coin: open time (ms), open, high, low, close, quote volume, taker-buy quote volume */
export interface LiveBar { t: number; o: number; hi: number; lo: number; c: number; qv: number; tb: number }
export interface LiveCoinFlow { price: number | null; fundCur: number | null; bar: LiveBar | null }

/** Real-time per-second orderflow for one coin sheet: markPrice@1s (live funding rate) + kline_15m (live price and the forming 15-minute candle). */
export function useLiveCoinFlow(sym: string | null): LiveCoinFlow {
  const [flow, setFlow] = useState<LiveCoinFlow>({ price: null, fundCur: null, bar: null });
  useEffect(() => {
    setFlow({ price: null, fundCur: null, bar: null });
    if (!sym) return;
    const s = sym.toLowerCase();
    const buf: LiveCoinFlow = { price: null, fundCur: null, bar: null };
    let dirty = false;
    const stop = binanceStream([`${s}@markPrice@1s`, `${s}@kline_15m`], (stream, d) => {
      if (stream.includes('@markPrice')) {
        const r = Number(d?.r);
        if (Number.isFinite(r)) { buf.fundCur = r; dirty = true; }
      } else if (d?.k) {
        const b: LiveBar = { t: Number(d.k.t), o: Number(d.k.o), hi: Number(d.k.h), lo: Number(d.k.l), c: Number(d.k.c), qv: Number(d.k.q), tb: Number(d.k.Q) };
        if (Object.values(b).every(Number.isFinite) && b.c > 0) { buf.price = b.c; buf.bar = b; dirty = true; }
      }
    });
    const id = window.setInterval(() => { if (dirty) { dirty = false; setFlow({ ...buf }); } }, 250);
    return () => { stop(); window.clearInterval(id); };
  }, [sym]);
  return flow;
}

/** Binance mark price (what Binance uses for unrealized P&L) of each symbol, pushed every second over the WebSocket
 *  (<sym>@markPrice@1s is Binance's fastest mark-price stream). One REST read first so a number shows before the first push.
 *  `key` = comma-joined sorted symbols, e.g. "ETHUSDT,TRXUSDT". */
export function useMarkPrices(key: string): Record<string, number> {
  const [mark, setMark] = useState<Record<string, number>>({});
  useEffect(() => {
    if (!key) return;
    let off = false;
    const syms = key.split(',');
    Promise.all(syms.map(async (sym) => {
      const p = await fetch(`https://fapi.binance.com/fapi/v1/premiumIndex?symbol=${sym}`).then((r) => (r.ok ? r.json() : null)).then((x) => Number(x?.markPrice))
        .catch(() => fetch(`https://data-api.binance.vision/api/v3/ticker/price?symbol=${sym}`).then((r) => (r.ok ? r.json() : null)).then((x) => Number(x?.price)).catch(() => NaN));
      return [sym, p] as const;
    })).then((rows) => {
      const got: Record<string, number> = {};
      for (const [sym, p] of rows) if (Number.isFinite(p) && p > 0) got[sym] = p;
      if (!off && Object.keys(got).length) setMark((m) => ({ ...got, ...m }));   // a WebSocket push that already arrived wins
    });
    const stop = binanceStream(syms.map((x) => `${x.toLowerCase()}@markPrice@1s`), (_st, d) => {
      const p = Number(d?.p), sym = String(d?.s ?? '');
      if (!off && sym && Number.isFinite(p) && p > 0) setMark((m) => (m[sym] === p ? m : { ...m, [sym]: p }));
    });
    return () => { off = true; stop(); };
  }, [key]);
  return mark;
}
