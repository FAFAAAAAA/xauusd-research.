/**
 * Radar: coins that are CLOSE to a bot signal, read from Binance public market data with the bot's own rules
 * (public/bot/snr_bot.py 2026.12.08.1: PAIR A FINAL — P12S + P12B, Pure 1:2 TP/SL). Nothing is traded here.
 *
 *  P12S SELL (xs, bot 2026.12.12.1+): liquid USDT altcoins (30 d avg >= $20 jt, non-BTC), D1 < EMA50(D1). A strong red H4 candle
 *                  (body >= 1.2 ATR14(H4), body/range >= 0.45) closes below the lowest low of the previous 10 H4 candles, then
 *                  H1 Pullback-Retest (RTx: first green H1 <= 6h, then H1 close < green_low <= 8h). SL = 1.2 ATR14(H4) (0.4%..5%), TP 1:2.
 *                  Anti-flush: held when BTC 24h return < -3%.
 *  P12B BUY  (xb): BTC trigger, computed live every minute: BTC D1 > EMA50(D1), H1 > EMA200(H1), next H1 close
 *                  >= (close 2 bars back) x 1.018 -> Market BUY Top-8 altcoins by RS24 vs BTC, SL 2.0 ATR(H1), Pure TP 1:2.
 *  L8 BUY    (l8, bot 2026.12.12.1+): live every minute on 5m data. Trigger: BTC 2h (24 x 5m) >= +1.0%
 *                  and BTC smart-money div = ln(top-trader position L/S) - ln(all-account L/S) >= 0.55. Coins (31): lagging BTC
 *                  (2h <= BTC 2h - 0.4% and >= -0.5%), entry when a green 5m candle closes above the prior 48-candle high with
 *                  taker buy >= 56% and volume >= 1.5x, only on coins whose SuperTrend+ H4 (ATR120 x3, 2 closes) is up and only when
 *                  >= 3 L8 triggers fired in the last 60 min (the radar cannot see that count). SL clip(2 ATR14 H1, 1.5%..6%), Pure TP 1:2.
 *  Confirmations (confirm_live, bot 2026.12.10.2+ / .6+): P12S is held while BTC top-trader L/S < 1.15; the P12B trigger is
 *                  held while the BTC all-account L/S is above its 30-day mean (retail crowded long).
 */
import { radarDist } from '../core/radar-gauge';
const FAPI = 'https://fapi.binance.com/fapi/v1';
const SPOT = 'https://data-api.binance.vision/api/v3';
const H1 = 3_600_000, H4 = 4 * H1;
const NOT_COINS = new Set(['USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT']);
const PV = 5, XS_KEEP = 8, MIN_VOL = 20_000_000, NEAR = 1.0;
const XS_SLK = 1.2, XS_BODY = 1.2, XS_BR = 0.45, XS_SL_MIN = 0.004, XS_SL_MAX = 0.05, XS_BTC_DROP = -0.03, XS_DON = 10;
const XS_RTX_GREEN_H = 6, XS_RTX_TRIG_H = 8;
const XB_TRIG = 0.018, XB_SLK = 2.0, XB_TOP = 8;
export const RADAR_VERSION = 9;
const FD = 'https://fapi.binance.com/futures/data';
const L8_COINS = ['1000PEPEUSDT', '1000SHIBUSDT', 'AAVEUSDT', 'ADAUSDT', 'APTUSDT', 'ARBUSDT', 'ATOMUSDT', 'AVAXUSDT', 'BCHUSDT', 'BNBUSDT', 'CRVUSDT',
  'DOGEUSDT', 'DOTUSDT', 'ETCUSDT', 'ETHUSDT', 'FILUSDT', 'HBARUSDT', 'INJUSDT', 'LDOUSDT', 'LINKUSDT', 'LTCUSDT', 'NEARUSDT', 'OPUSDT',
  'SOLUSDT', 'SUIUSDT', 'TIAUSDT', 'TRXUSDT', 'UNIUSDT', 'WLDUSDT', 'XLMUSDT', 'XRPUSDT'];
const L8_R2 = 0.010, L8_LAG = 0.004, L8_FLOOR = -0.005, L8_DIV = 0.55, L8_SLK = 2.0, L8_SL_MIN = 0.015, L8_SL_MAX = 0.06, M5 = 300_000;
const TOP_MIN = 1.15;

export type K = [number, number, number, number, number, number];   // open ms, o, h, l, c, quote volume
export type RadarStrat = 'xs' | 'xb' | 'l8' | 'ob';
export type RadarStage = 'near' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready' | 'ob_limit' | 'ob_held';
/** per coin, fixed until the next H1 close (P12S) or the next minute (P12B) */
export interface RadarBase {
  sym: string;
  strat: RadarStrat;
  side: 'BUY' | 'SELL';
  level: number;
  trigger: number;
  sl: number;
  tp: number;
  atr: number;
  note: string;
  stage?: RadarStage;
  at?: number;
  /** OB zone (body of the order block candle) */
  zt?: number;
  zb?: number;
}
export interface RadarItem extends RadarBase { price: number | null; dist: number | null; status: string; held?: string; conf?: boolean }
/** live state of the confirmations and the L8 trigger (shown above the coin list) */
export interface RadarConfirm { on: boolean; top: number | null; retail: number | null; retailMean: number | null }
export interface RadarL8 { on: boolean; br2: number | null; div: number | null; ready: boolean }
export interface RadarData {
  v?: number;
  bar: number;
  builtAt: number;
  btcDrop: number | null;
  btcRef24?: number | null;
  btcUp: boolean;
  xb?: boolean;
  /** L8 switched on in Kontrol bot (unset = on) */
  l8?: boolean;
  /** confirmations switched on in Kontrol bot (unset = on) */
  cf?: boolean;
  topRs?: string[];
  items: RadarBase[];
  tried?: number;
  failed?: number;
}

async function get(url: string): Promise<any> {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(9000) });
  if (!r.ok) throw new Error(`${r.status}`);
  return r.json();
}
async function klines(sym: string, interval: string, limit: number, now: number): Promise<K[]> {
  const q = `symbol=${sym}&interval=${interval}&limit=${limit}`;
  let rows: any[];
  try { rows = await get(`${FAPI}/klines?${q}`); } catch { rows = await get(`${SPOT}/klines?symbol=${sym}&interval=${interval}&limit=${Math.min(limit, 1000)}`); }
  return rows.filter((r) => Number(r[6]) < now).map((r) => [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[7])] as K);
}
/** run tasks with a small concurrency (Binance weight stays low); no new task starts after the deadline (the function has 60 s) */
let DEADLINE = Infinity;
/** coins checked / failed in the current build (a build with many failures must not replace a good one) */
let TRIED = 0, FAILED = 0;
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => { while (i < items.length && Date.now() < DEADLINE) { const x = items[i++]; TRIED++; try { await fn(x); } catch { FAILED++; /* one coin failing never stops the radar */ } } }));
  FAILED += Math.max(0, items.length - i);   // not started before the deadline = not checked
}
const emaSeries = (v: number[], n: number) => { const a = 2 / (n + 1), o = [v[0]]; for (let i = 1; i < v.length; i++) o.push(a * v[i] + (1 - a) * o[i - 1]); return o; };
const emaLast = (v: number[], n: number) => emaSeries(v, n)[v.length - 1];
/** Wilder ATR series exactly like the bot's wilder() (first TR = high - low) */
export function wilderSeries(k: K[], n: number): number[] {
  const out: number[] = [];
  let a = -1;
  for (let i = 0; i < k.length; i++) {
    const hi = k[i][2], lo = k[i][3], pc = i ? k[i - 1][4] : k[0][4];
    const tr = Math.max(hi - lo, Math.abs(hi - pc), Math.abs(lo - pc));
    a = a < 0 ? tr : a + (tr - a) / n;
    out.push(a);
  }
  return out;
}
const vol30 = (d1: K[]) => d1.slice(-30).reduce((s, r) => s + r[5], 0) / Math.min(30, d1.length);

/** PAIR A FINAL evaluates both P12S (rolling H4 + H1 RTx) and P12B (BTC H1) on every H1 close. */
export const radarBar = (now: number) => Math.floor(now / H1) * H1;

/** the level the next H4 candle must close below: lowest low of the 10 candles before index k (snr_bot.py X1S_DON) */
export function donLevel(h4: K[], k: number): number {
  let m = Infinity;
  for (let j = Math.max(0, k - XS_DON); j < k; j++) m = Math.min(m, h4[j][3]);
  return m;
}

/** Did bar n-1 or n-2 just give a P12S signal? (same rule as snr_bot.py x1s_h4_signal: strong red candle closing below the 10-candle low) */
export function xsRecentBreakdown(h4: K[]): { k: number; breakCloseMs: number; level: number; atr: number; lastClose: number } | null {
  const n = h4.length;
  if (n < 100) return null;
  const a4 = wilderSeries(h4, 14);
  for (let k = n - 1; k >= n - 2; k--) {
    const [, o, h, l, c] = h4[k];
    const rng = h - l;
    if (!(c > 0 && rng > 0 && o > c && (o - c) / rng >= XS_BR)) continue;
    if (!(a4[k] > 0 && o - c >= XS_BODY * a4[k])) continue;
    const lv = donLevel(h4, k);
    if (c < lv) return { k, breakCloseMs: h4[k][0] + H4, level: lv, atr: a4[k], lastClose: h4[n - 1][4] };
  }
  return null;
}

/** P12S candidate: either an active post-breakdown H1 RTx watch, or approaching an unused H4 support (SLmax 8%). */
export function xsCandidate(h4: K[], h1?: K[], now?: number): { stage: RadarStage; level: number; trigger: number; sl: number; tp: number; atr: number; at?: number } | null {
  const n = h4.length;
  if (n < 100) return null;
  const brk = xsRecentBreakdown(h4);
  if (brk && h1 && h1.length) {
    const after = h1.filter((b) => b[0] >= brk.breakCloseMs).slice(0, XS_RTX_TRIG_H);
    const elapsedH = now != null ? (now - brk.breakCloseMs) / H1 : after.length;
    if (elapsedH < XS_RTX_TRIG_H) {
      let greenLow: number | null = null;
      let fired = false;
      for (let i = 0; i < after.length; i++) {
        const b = after[i];
        if (greenLow == null) {
          if (i < XS_RTX_GREEN_H && b[4] > b[1]) greenLow = b[3];
        } else if (b[4] < greenLow) {
          fired = true;
          break;
        }
      }
      if (fired) return null;
      const sd = XS_SLK * brk.atr;
      if (greenLow != null) {
        const slPct = sd / greenLow;
        if (slPct >= XS_SL_MIN && slPct <= XS_SL_MAX) {
          return { stage: 'rtx', level: brk.level, trigger: greenLow, sl: greenLow + sd, tp: greenLow - 2 * sd, atr: brk.atr, at: brk.breakCloseMs };
        }
        return null;
      }
      if (elapsedH < XS_RTX_GREEN_H) {
        const ref = after.length ? after[after.length - 1][4] : brk.lastClose;
        const slPct = sd / ref;
        if (slPct >= XS_SL_MIN && slPct <= XS_SL_MAX) {
          return { stage: 'wait_green', level: brk.level, trigger: brk.level, sl: ref + sd, tp: ref - 2 * sd, atr: brk.atr, at: brk.breakCloseMs };
        }
        return null;
      }
    }
  }
  const atr = wilderSeries(h4, 14)[n - 1], close = h4[n - 1][4];
  if (!(atr > 0) || !(close > 0)) return null;
  const lv = donLevel(h4, n);                       // the next candle must close below this
  if ((close - lv) / atr > 3) return null;
  const sd = XS_SLK * atr, slPct = sd / lv;
  if (slPct < XS_SL_MIN || slPct > XS_SL_MAX) return null;
  return { stage: 'near', level: lv, trigger: lv, sl: lv + sd, tp: lv - 2 * sd, atr };
}

export async function buildRadar(now: number, enabled: { xs: boolean; xb: boolean; l8?: boolean; cf?: boolean }): Promise<RadarData> {
  DEADLINE = now + 45_000; TRIED = 0; FAILED = 0;
  const bar = radarBar(now);
  const [info, tick, btcH1, btcD1] = await Promise.all([
    get(`${FAPI}/exchangeInfo`).catch(() => null),
    get(`${FAPI}/ticker/24hr`).catch(() => [] as any[]),
    klines('BTCUSDT', '1h', 300, now).catch(() => [] as K[]),
    klines('BTCUSDT', '1d', 400, now).catch(() => [] as K[]),
  ]);
  const trading = new Set<string>();
  for (const s of info?.symbols ?? []) if (s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING') trading.add(s.symbol);
  const ok = (s: string) => !trading.size || trading.has(s);
  const btcDrop = btcH1.length >= 25 ? btcH1[btcH1.length - 1][4] / btcH1[btcH1.length - 25][4] - 1 : null;
  const btcRef24 = btcH1.length >= 24 ? btcH1[btcH1.length - 24][4] : null;
  const btcUp = btcD1.length >= 51 && btcD1[btcD1.length - 1][4] > emaLast(btcD1.map((r) => r[4]), 50)
    && btcH1.length >= 210 && btcH1[btcH1.length - 1][4] > emaLast(btcH1.map((r) => r[4]), 200);
  const tickList: any[] = Array.isArray(tick) ? tick : [];
  const btc24Pct = Number(tickList.find((t: any) => t.symbol === 'BTCUSDT')?.priceChangePercent ?? 0);
  const topRs: string[] = tickList
    .filter((t: any) => ok(t.symbol) && t.symbol.endsWith('USDT') && t.symbol !== 'BTCUSDT' && !NOT_COINS.has(t.symbol) && Number(t.quoteVolume) >= MIN_VOL)
    .sort((a: any, b: any) => (Number(b.priceChangePercent) - btc24Pct) - (Number(a.priceChangePercent) - btc24Pct))
    .slice(0, XB_TOP)
    .map((t: any) => String(t.symbol).replace(/USDT$/, ''));
  const items: RadarBase[] = [];
  if (enabled.xs) {
    const cand: string[] = tickList.filter((t: any) => ok(t.symbol) && t.symbol.endsWith('USDT') && t.symbol !== 'BTCUSDT' && !NOT_COINS.has(t.symbol) && Number(t.quoteVolume) >= 0.25 * MIN_VOL)
      .sort((a: any, b: any) => Number(b.quoteVolume) - Number(a.quoteVolume)).slice(0, 120).map((t: any) => String(t.symbol));
    await pool(cand, 8, async (sym) => {
      const d1 = await klines(sym, '1d', 400, now);
      if (d1.length < 60 || vol30(d1) < MIN_VOL) return;
      if (!(d1[d1.length - 1][4] < emaLast(d1.map((r) => r[4]), 50))) return;
      const h4 = await klines(sym, '4h', 1500, now);
      if (h4.length < 100) return;
      const brk = xsRecentBreakdown(h4);
      const h1 = brk ? await klines(sym, '1h', 16, now).catch(() => [] as K[]) : undefined;
      const c = xsCandidate(h4, h1, now);
      if (!c) return;
      const note = c.stage === 'rtx'
        ? 'H1 retest aktif (RTx) · SL 1,2 ATR · Pure 1:2'
        : c.stage === 'wait_green'
          ? 'low 10 candle H4 jebol kuat · tunggu 1 candle H1 hijau (RTx)'
          : `low 10 candle H4, body ≥ ${String(XS_BODY).replace('.', ',')} ATR → H1 RTx`;
      items.push({ sym, strat: 'xs', side: 'SELL', level: c.level, trigger: c.trigger, sl: c.sl, tp: c.tp, atr: c.atr, note, stage: c.stage, at: c.at });
    });
  }
  if (!btcH1.length && enabled.xs) FAILED += 5;
  return { v: RADAR_VERSION, bar, builtAt: Date.now(), btcDrop, btcRef24, btcUp, xb: enabled.xb, l8: enabled.l8 !== false, cf: enabled.cf !== false, topRs, items, tried: TRIED, failed: FAILED };
}

/** P12B trigger for the next H1 close (live, kept 60 s): null when BTC's trend filters are off or 2h already >= +1.8% */
let XB: { at: number; item: RadarBase | null } = { at: 0, item: null };
async function xbItem(now: number, topRs?: string[]): Promise<RadarBase | null> {
  if (XB.at && now - XB.at < 60_000) return XB.item;
  let item: RadarBase | null = null;
  try {
    const [h1, d1] = await Promise.all([klines('BTCUSDT', '1h', 1000, now), klines('BTCUSDT', '1d', 400, now)]);
    const n = h1.length, c = h1.map((r) => r[4]);
    if (n >= 210 && d1.length >= 55) {
      const lastR2 = c[n - 1] / c[n - 3] - 1;
      const up = d1[d1.length - 1][4] > emaLast(d1.map((r) => r[4]), 50) && c[n - 1] > emaLast(c, 200);
      const atr = wilderSeries(h1, 14)[n - 1];
      if (up && lastR2 < XB_TRIG && atr > 0) {
        const base = c[n - 2], trig = base * (1 + XB_TRIG), sl = trig - XB_SLK * atr;
        const leaders = topRs?.length ? `: ${topRs.slice(0, 8).join(', ')}` : '';
        item = { sym: 'BTCUSDT', strat: 'xb', side: 'BUY', level: base, trigger: trig, sl, tp: trig + 2 * (trig - sl), atr, note: `pemicu BTC +1,8% → BUY Top-8 RS24${leaders}` };
      }
    }
  } catch { item = XB.item; /* keep the last one on a failed call */ }
  XB = { at: now, item };
  return item;
}

/** a Binance futures-data ratio (5m or 1h rows), oldest first: [timestamp ms, longShortRatio] */
async function ratios(path: string, period: string, limit: number, endTime?: number): Promise<Array<[number, number]>> {
  const rows: any[] = await get(`${FD}/${path}?symbol=BTCUSDT&period=${period}&limit=${limit}${endTime ? `&endTime=${endTime}` : ''}`);
  return rows.map((r) => [Number(r.timestamp), Number(r.longShortRatio)] as [number, number]).filter((r) => r[1] > 0);
}

/** confirmations, live (kept 60 s): BTC top-trader position L/S, and the BTC all-account L/S against its 30-day hourly mean */
let CF: { at: number; v: Omit<RadarConfirm, 'on'> } = { at: 0, v: { top: null, retail: null, retailMean: null } };
async function confirmLive(now: number): Promise<Omit<RadarConfirm, 'on'>> {
  if (CF.at && now - CF.at < 60_000) return CF.v;
  const v: Omit<RadarConfirm, 'on'> = { ...CF.v };
  try { const t = await ratios('topLongShortPositionRatio', '5m', 2); v.top = t.length ? t[t.length - 1][1] : null; } catch { /* keep the last value */ }
  try {
    const [cur, h2] = await Promise.all([ratios('globalLongShortAccountRatio', '5m', 2), ratios('globalLongShortAccountRatio', '1h', 500)]);
    const h1 = h2.length ? await ratios('globalLongShortAccountRatio', '1h', 500, h2[0][0] - 1).catch(() => []) : [];
    const end = now - 300_000, hrs = [...h1, ...h2].filter((r) => r[0] >= now - 30 * 86_400_000 && r[0] <= end);
    v.retail = cur.length ? cur[cur.length - 1][1] : null;
    v.retailMean = hrs.length >= 100 ? hrs.reduce((a, r) => a + r[1], 0) / hrs.length : null;
  } catch { /* keep the last value */ }
  CF = { at: now, v };
  return v;
}

type K5 = [number, number, number, number, number, number, number];   // open ms, o, h, l, c, base volume, taker-buy base volume
async function k5(sym: string, limit: number, now: number): Promise<K5[]> {
  const rows: any[] = await get(`${FAPI}/klines?symbol=${sym}&interval=5m&limit=${limit}`);
  return rows.filter((r) => Number(r[6]) < now).map((r) => [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[5]), Number(r[9])] as K5);
}

/** SuperTrend+ trend of the last closed candle (same as snr_bot.py supertrend_plus: ATR = mean TR over 120, x3, 2 closes to flip) */
export function supertrendPlus(k: K[], per = 120, mult = 3, need = 2): number {
  const n = k.length;
  if (n < per + 30) return 0;
  const tr = k.map((r, i) => (i ? Math.max(r[2] - r[3], Math.abs(r[2] - k[i - 1][4]), Math.abs(r[3] - k[i - 1][4])) : r[2] - r[3]));
  let up = NaN, dn = NaN, trend = 1, cnt = 0, s = 0;
  for (let i = 0; i < per; i++) s += tr[i];
  for (let i = per - 1; i < n; i++) {
    if (i >= per) s += tr[i] - tr[i - per];
    const atr = s / per, src = (k[i][2] + k[i][3]) / 2, u = src - mult * atr, d = src + mult * atr;
    if (Number.isNaN(up)) { up = u; dn = d; continue; }
    const u1 = up, d1 = dn;
    up = k[i - 1][4] > u1 ? Math.max(u, u1) : u;
    dn = k[i - 1][4] < d1 ? Math.min(d, d1) : d;
    const c = k[i][4];
    if ((trend === 1 && c < u1) || (trend === -1 && c > d1)) { cnt++; if (cnt >= need) { trend = -trend; cnt = 0; } } else cnt = 0;
  }
  return trend;
}

/** L8 live (kept 60 s): the BTC trigger, and while BTC is at least half way (+0.5% / 2h) the lagging coins with
 *  the level their next 5m candle must close above (prior 48-candle high). Same rules as snr_bot.py l8_btc_gate / l8_coin_signal. */
let L8S: { at: number; st: Omit<RadarL8, 'on'>; items: RadarBase[] } = { at: 0, st: { br2: null, div: null, ready: false }, items: [] };
async function l8Live(now: number): Promise<{ st: Omit<RadarL8, 'on'>; items: RadarBase[] }> {
  if (L8S.at && now - L8S.at < 60_000) return L8S;
  const st: Omit<RadarL8, 'on'> = { br2: null, div: null, ready: false };
  let items: RadarBase[] = [];
  try {
    const b5 = await k5('BTCUSDT', 30, now);
    const n = b5.length;
    if (n >= 25 && b5[n - 25][0] === b5[n - 1][0] - 24 * M5) {
      const c = b5[n - 1][4], t5 = b5[n - 1][0] + M5;
      st.br2 = c / b5[n - 25][4] - 1;
      try {
        const end = t5 - M5;
        const [top, acc] = await Promise.all([ratios('topLongShortPositionRatio', '5m', 3, end), ratios('globalLongShortAccountRatio', '5m', 3, end)]);
        const tp = top.filter((r) => r[0] <= end).pop(), ac = acc.filter((r) => r[0] <= end).pop();
        if (tp && ac && end - tp[0] <= H1 && end - ac[0] <= H1) st.div = Math.log(tp[1]) - Math.log(ac[1]);
      } catch { /* div unknown */ }
      st.ready = st.br2 >= L8_R2 && st.div != null && st.div >= L8_DIV;
      if (st.br2 >= L8_R2 / 2) {
        const found: Array<{ sym: string; hi: number; close: number }> = [];
        await pool(L8_COINS, 8, async (sym) => {
          const k = await k5(sym, 60, now), m = k.length;
          if (m < 49 || k[m - 1][0] + M5 !== t5 || k[m - 48][0] !== k[m - 1][0] - 47 * M5) return;
          const close = k[m - 1][4], c24 = k[m - 24][4];          // the next candle's 2h reference (24 candles before it)
          const ar2 = c24 > 0 ? close / c24 - 1 : NaN;
          if (!(ar2 <= (st.br2 as number) - L8_LAG && ar2 >= L8_FLOOR)) return;
          found.push({ sym, hi: Math.max(...k.slice(m - 48).map((r) => r[2])), close });
        });
        found.sort((a, b) => (a.hi - a.close) / a.close - (b.hi - b.close) / b.close);
        await pool(found.slice(0, 8), 4, async (f) => {
          if (supertrendPlus(await klines(f.sym, '4h', 700, now)) !== 1) return;     // bot: coin SuperTrend+ H4 must be up
          const h1 = await klines(f.sym, '1h', 200, now);
          const atr = wilderSeries(h1, 14)[h1.length - 1];
          if (!(atr > 0)) return;
          const slp = Math.min(L8_SL_MAX, Math.max(L8_SL_MIN, (L8_SLK * atr) / f.hi)), sd = f.hi * slp;
          items.push({ sym: f.sym, strat: 'l8', side: 'BUY', level: f.hi, trigger: f.hi, sl: f.hi - sd, tp: f.hi + 2 * sd, atr: sd,
            note: `tertinggal dari BTC · tembus high 4 jam (taker ≥ 56%, volume ≥ 1,5×) · SL ${(slp * 100).toFixed(1).replace('.', ',')}%`, stage: st.ready ? 'l8_ready' : 'l8_gate' });
        });
      }
    }
  } catch { items = L8S.items; /* keep the last list on a failed call */ }
  L8S = { at: now, st, items };
  return L8S;
}

let PX: { at: number; px: Record<string, number> } = { at: 0, px: {} };
/** live view: distance of the live price to each signal, near ones only, nearest first */
export interface ObRadar { at: number; hold?: boolean; err?: string; items: Array<{ sym: string; side: 1 | -1; top: number; bot: number; entry: number; sl: number; tp: number; st: 'l' | 'h' | 'w' | 'x'; bos: number; why?: string }> }
const OB_NOTE: Record<string, string> = { l: 'Limit terpasang di Binance', h: 'Ditahan (jam 04–08 UTC / rem / slot penuh)', w: 'Menunggu margin', x: 'Di bawah minimum Binance' };

export async function radarView(data: RadarData, now: number, ob?: ObRadar | null) {
  let px: Record<string, number> = {};
  if (PX.at && now - PX.at < 15_000) px = PX.px;
  else {
    try {
      const r = await fetch(`${FAPI}/ticker/price`, { cache: 'no-store', signal: AbortSignal.timeout(4000) });
      if (!r.ok) throw new Error(`${r.status}`);
      for (const t of await r.json()) px[t.symbol] = Number(t.price);
      PX = { at: now, px };
    } catch { if (now - PX.at < 600_000) px = PX.px; /* else: distances unknown */ }
  }
  const liveBtc = px['BTCUSDT'];
  const btcDrop = liveBtc != null && data.btcRef24 ? liveBtc / data.btcRef24 - 1 : data.btcDrop;
  const base = (data.items ?? []).filter((b) => b.strat === 'xs');
  const cfOn = data.cf !== false, l8On = data.l8 !== false;
  const [xb, cf, l8] = await Promise.all([
    data.xb ? xbItem(now, data.topRs) : Promise.resolve(null),
    confirmLive(now).catch(() => CF.v),
    l8On ? l8Live(now).catch(() => L8S) : Promise.resolve(null),
  ]);
  if (xb) base.push(xb);
  if (l8) base.push(...l8.items);
  // OB setups as the bot reported them (fresh for 75 min = one H1 scan + margin)
  if (ob && now - ob.at < 75 * 60_000) for (const s of ob.items) {
    base.push({ sym: s.sym, strat: 'ob', side: s.side > 0 ? 'BUY' : 'SELL', level: s.entry, trigger: s.entry, sl: s.sl, tp: s.tp, atr: Math.abs(s.entry - s.sl),
      note: s.why || (OB_NOTE[s.st] ?? ''), stage: s.st === 'l' ? 'ob_limit' : 'ob_held', at: s.bos, zt: s.top, zb: s.bot });
  }
  const topHeld = cfOn && cf.top != null && cf.top < TOP_MIN;
  const retailHeld = cfOn && cf.retail != null && cf.retailMean != null && cf.retail > cf.retailMean;
  const out: RadarItem[] = [];
  for (const b of base) {
    const price = px[b.sym] ?? null;
    const dist = radarDist(b, price); let status: string;
    if (b.strat === 'xs') {
      if (b.stage === 'rtx') {
        status = dist != null && dist < 0 ? 'H1 retest tembus low hijau: Market SELL jika H1 tutup di bawahnya' : 'H1 retest aktif: tunggu H1 tutup di bawah low candle hijau';
      } else if (b.stage === 'wait_green') {
        status = 'Low 10 candle H4 sudah jebol kuat: tunggu 1 candle H1 hijau lalu jebol low-nya';
      } else {
        status = dist != null && dist < 0 ? 'Sudah tembus low 10 candle H4, tapi candle H4 belum close: jebol bila H4 tutup merah ≥ 1,2 ATR di bawahnya' : 'Turun ke low 10 candle H4 lalu tutup merah ≥ 1,2 ATR di bawahnya → H1 RTx';
      }
    } else if (b.strat === 'ob') {
      status = b.stage !== 'ob_limit' ? b.note : dist != null && dist <= 0 ? 'Harga di limit: posisi terisi di sini' : `Limit ${b.side} menunggu di tengah order block`;
    } else if (b.strat === 'l8') {
      status = b.stage !== 'l8_ready' ? 'Pemicu L8 belum lengkap (BTC +1% / 2 jam, smart money ≥ 0,55): koin ini kandidat'
        : dist != null && dist < 0 ? 'Sudah di atas high 4 jam: BUY jika candle M5 tutup hijau dengan taker ≥ 56% dan volume ≥ 1,5×'
          : 'Pemicu L8 siap: tunggu candle M5 tutup di atas high 4 jam (bot juga butuh ≥ 3 sinyal L8 dalam 1 jam)';
    } else {
      status = dist != null && dist < 0 ? 'BTC sudah di atas pemicu +1,8%: BUY Top-8 RS24 jika H1 tutup di atasnya' : 'BTC naik ke pemicu +1,8% lalu H1 tutup di atasnya (BUY Top-8 RS24)';
    }
    if (b.strat !== 'ob' && dist != null && (dist > NEAR || dist < -1)) continue;   // OB: every live setup is shown (they are real orders)
    let held: string | undefined;
    if (b.strat === 'xs' && btcDrop != null && btcDrop < XS_BTC_DROP) held = 'Ditahan: BTC turun lebih dari 3% dalam 24 jam';
    else if (b.strat === 'xs' && topHeld) held = `Ditahan: L/S top trader BTC ${(cf.top as number).toFixed(2).replace('.', ',')} di bawah 1,15`;
    else if (b.strat === 'xb' && retailHeld) held = 'Ditahan: ritel BTC ramai long (di atas rata-rata 30 hari)';
    if (b.strat === 'ob' && b.stage === 'ob_held') held = b.note;
    if (held) status = held;
    // confirmation passed (card shown green): P12S top-trader filter, P12B retail filter, L8 smart-money trigger; only with the switch on
    const conf = !held && (b.strat === 'ob' ? b.stage === 'ob_limit' : b.strat === 'l8' ? b.stage === 'l8_ready'
      : cfOn && (b.strat === 'xs' ? cf.top != null && cf.top >= TOP_MIN : cf.retail != null && cf.retailMean != null && cf.retail <= cf.retailMean));
    out.push({ ...b, price, dist, status, held, conf });
  }
  out.sort((a, b) => Math.abs(a.dist ?? 5) - Math.abs(b.dist ?? 5));
  const confirm: RadarConfirm = { on: cfOn, ...cf };
  const l8s: RadarL8 = { on: l8On, ...(l8?.st ?? { br2: null, div: null, ready: false }) };
  // OB bot status (not shown as text: lets the owner / support see when the bot last reported and its last OB error)
  const obInfo = ob ? { at: ob.at, n: ob.items.length, resting: ob.items.filter((s) => s.st === 'l').length, err: ob.err || undefined } : null;
  return { bar: data.bar, builtAt: data.builtAt, items: out, btcUp: data.btcUp, btcDrop, confirm, l8: l8s, obInfo, building: false };
}
