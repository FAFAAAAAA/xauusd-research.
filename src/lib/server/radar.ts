/**
 * Radar: coins that are CLOSE to a bot signal, read from Binance public market data with the bot's own rules
 * (public/bot/snr_bot.py 2026.12.16.2: clean 1 SELL P12S-HF + 1 BUY SQZ-A + Perisai BTC H1 EMA, Pure 1:2 TP/SL). Nothing is traded here.
 *
 *  P12S-HF Direct SELL (xs): liquid USDT altcoins (30 d avg >= $30M, non-BTC, >= 60 daily bars), D1 < EMA50(D1).
 *                  A strong red rolling-H4 candle (body >= 1.2 ATR14(H4), body/range >= 0.45) closes below the lowest low of
 *                  the previous 6 rolling-H4 candles. Direct Market SELL at H1 close (NO H1 retest).
 *                  Orderflow: BTC Top-Trader Position L/S >= 1.15 (confirm_live) AND dual funding >= 0 (fail-closed).
 *                  SL = 1.4 ATR14(H4) (0.4%..5%), TP = 2x SL (Pure 1:2). BTC shield: BTC 24h >= -3% AND BTC H1 < EMA50(H1).
 *  SQZ-A Direct BUY (xb): liquid USDT altcoins (30 d avg >= $20M, non-BTC, >= 31 daily bars), D1 > EMA20(D1),
 *                  BTC 4h return > 0% AND BTC H1 > EMA20(H1). H1 closes above the prior 24h high with green body/range >= 45%, volume surge >= 1.5x
 *                  (168h mean), aggressive buyer ratio (taker buy quote / quote volume) >= 53%, AND dual funding <= 0 (fail-closed).
 *                  Direct Market BUY at H1 close, SL = 2.0 ATR14(H1) (0.4%..12%), TP = 2x SL (Pure 1:2).
 */
import { radarDist } from '../core/radar-gauge';

const FAPI = 'https://fapi.binance.com/fapi/v1';
const SPOT = 'https://data-api.binance.vision/api/v3';
const FD = 'https://fapi.binance.com/futures/data';
const H1 = 3_600_000, H4 = 4 * H1;
const NOT_COINS = new Set(['USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT']);

const MIN_VOL = 20_000_000;
const XS_MIN_VOL = 30_000_000;
const XS_SLK = 1.4, XS_BODY = 1.2, XS_BR = 0.45, XS_SL_MIN = 0.004, XS_SL_MAX = 0.05, XS_BTC_DROP = -0.03, XS_DON = 6;
const XB_SLK = 2.0, XB_SL_MIN = 0.004, XB_SL_MAX = 0.12;
const TOP_MIN = 1.15;
const NEAR_XS = 1.0, NEAR_XB = 1.5;

export const RADAR_VERSION = 14;

export type K = [number, number, number, number, number, number];   // open ms, o, h, l, c, quote volume
export type K7 = [number, number, number, number, number, number, number]; // + taker buy quote volume (r[10])
export type RadarStrat = 'xs' | 'xb' | 'l8' | 'ob';
export type RadarStage = 'near' | 'sqz' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready' | 'ob_limit' | 'ob_held';

/** per coin, rebuilt once per H1 close */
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
  zt?: number;
  zb?: number;
  fundSet?: number | null;
  fundCur?: number | null;
  fundOk?: boolean;
  vs1?: number | null;
  tbr1?: number | null;
  br1?: number | null;
  avgQv168?: number | null;
  /** P12S forming rolling-H4 candle (first 3 closed H1 bars) so live ticks compute exact body/ATR & body/range */
  h4Open?: number | null;
  h4Hi3?: number | null;
  h4Lo3?: number | null;
  bodyAtr?: number | null;
  br4?: number | null;
}

export interface RadarItem extends RadarBase {
  price: number | null;
  dist: number | null;
  status: string;
  held?: string;
  conf?: boolean;
}

/** live state of the orderflow / regime filters shown above the coin list */
export interface RadarConfirm {
  on: boolean;
  top: number | null;
  btcRet4: number | null;
  retail?: number | null;
  retailMean?: number | null;
}

export interface RadarL8 { on: boolean; br2: number | null; div: number | null; ready: boolean }

export interface RadarData {
  v?: number;
  bar: number;
  builtAt: number;
  btcDrop: number | null;
  btcRef24?: number | null;
  btcRet4?: number | null;
  btcRef4?: number | null;
  btcClose?: number | null;
  btcEma20?: number | null;
  btcEma50?: number | null;
  btcUp: boolean;
  xb?: boolean;
  l8?: boolean;
  cf?: boolean;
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

async function klines7(sym: string, interval: string, limit: number, now: number): Promise<K7[]> {
  const q = `symbol=${sym}&interval=${interval}&limit=${limit}`;
  let rows: any[];
  try { rows = await get(`${FAPI}/klines?${q}`); } catch { rows = await get(`${SPOT}/klines?symbol=${sym}&interval=${interval}&limit=${Math.min(limit, 1000)}`); }
  return rows.filter((r) => Number(r[6]) < now).map((r) => [Number(r[0]), Number(r[1]), Number(r[2]), Number(r[3]), Number(r[4]), Number(r[7]), Number(r[10])] as K7);
}

/** run tasks with bounded concurrency so Binance weight stays low */
let DEADLINE = Infinity;
let TRIED = 0, FAILED = 0;
async function pool<T>(items: T[], n: number, fn: (x: T) => Promise<void>) {
  let i = 0;
  await Promise.all(Array.from({ length: n }, async () => {
    while (i < items.length && Date.now() < DEADLINE) {
      const x = items[i++];
      TRIED++;
      try { await fn(x); } catch { FAILED++; /* one coin failing never stops the radar */ }
    }
  }));
  FAILED += Math.max(0, items.length - i);
}

const emaSeries = (v: number[], n: number) => { const a = 2 / (n + 1), o = [v[0]]; for (let i = 1; i < v.length; i++) o.push(a * v[i] + (1 - a) * o[i - 1]); return o; };
const emaLast = (v: number[], n: number) => emaSeries(v, n)[v.length - 1];

/** Wilder ATR series exactly like the bot's wilder() (first TR = high - low) */
export function wilderSeries(k: ReadonlyArray<readonly [number, number, number, number, number, ...number[]]>, n: number): number[] {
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

/** Aggregate closed H1 candles into rolling H4 aligned to the latest H1 close (exact match to snr_bot.py roll_h4_from_h1). */
export function rollH4FromH1(h1: K[]): K[] {
  const m = h1.length % 4;
  const out: K[] = [];
  for (let i = m; i + 3 < h1.length; i += 4) {
    const g = h1.slice(i, i + 4);
    if (g[3][0] - g[0][0] !== 3 * H1) continue;
    out.push([
      g[0][0],
      g[0][1],
      Math.max(g[0][2], g[1][2], g[2][2], g[3][2]),
      Math.min(g[0][3], g[1][3], g[2][3], g[3][3]),
      g[3][4],
      g[0][5] + g[1][5] + g[2][5] + g[3][5],
    ]);
  }
  return out;
}

const vol30 = (d1: K[]) => d1.slice(-30).reduce((s, r) => s + r[5], 0) / Math.min(30, d1.length);

/** PAIR A evaluates both P12S Direct (rolling H4) and SQZ-A (H1) on every H1 close. */
export const radarBar = (now: number) => Math.floor(now / H1) * H1;

/** Lowest low of the 6 rolling-H4 candles before index k (snr_bot.py X1S_DON) */
export function donLevel(h4: K[], k: number): number {
  let m = Infinity;
  for (let j = Math.max(0, k - XS_DON); j < k; j++) m = Math.min(m, h4[j][3]);
  return m;
}

/** Did bar n-1 just give a P12S Direct breakdown signal? (same rule as snr_bot.py x1s_h4_signal) */
export function xsRecentBreakdown(h4: K[]): { k: number; breakCloseMs: number; level: number; atr: number; lastClose: number } | null {
  const n = h4.length;
  if (n < 30) return null;
  const a4 = wilderSeries(h4, 14);
  const k = n - 1;
  const [, o, h, l, c] = h4[k];
  const rng = h - l;
  if (!(c > 0 && rng > 0 && o > c && (o - c) / rng >= XS_BR)) return null;
  if (!(a4[k] > 0 && o - c >= XS_BODY * a4[k])) return null;
  const lv = donLevel(h4, k);
  if (c < lv) return { k, breakCloseMs: h4[k][0] + H4, level: lv, atr: a4[k], lastClose: c };
  return null;
}

/** P12S-HF Direct candidate (bot 2026.12.16.1): approaching the 6-candle rolling H4 low (SL = 1.4 ATR, 0.4%..5%, Pure 1:2, NO retest). */
export function xsCandidate(h4: K[]): { stage: RadarStage; level: number; trigger: number; sl: number; tp: number; atr: number } | null {
  const n = h4.length;
  if (n < 30) return null;
  const atr = wilderSeries(h4, 14)[n - 1], close = h4[n - 1][4];
  if (!(atr > 0) || !(close > 0)) return null;
  const lv = donLevel(h4, n);
  if ((close - lv) / atr > 2.5) return null;
  const sd = XS_SLK * atr, slPct = sd / lv;
  if (slPct < XS_SL_MIN || slPct > XS_SL_MAX) return null;
  return { stage: 'near', level: lv, trigger: lv, sl: lv + sd, tp: lv - 2 * sd, atr };
}

/** SQZ-A Direct BUY candidate (bot 2026.12.16.1): approaching the prior 24h H1 high (SL = 2.0 ATR H1, 0.4%..12%, Pure 1:2). */
export function sqzCandidate(h1: K7[]): { stage: RadarStage; level: number; trigger: number; sl: number; tp: number; atr: number; vs1: number | null; tbr1: number | null; br1: number | null; avgQv168: number | null } | null {
  const n = h1.length;
  if (n < 168) return null;
  const atr = wilderSeries(h1, 14)[n - 1], last = h1[n - 1], close = last[4];
  if (!(atr > 0) || !(close > 0)) return null;
  let hi24 = -Infinity;
  for (let i = n - 24; i < n; i++) hi24 = Math.max(hi24, h1[i][2]);
  if (!(hi24 > 0)) return null;
  if ((hi24 - close) / atr > 2.5) return null;
  const sd = XB_SLK * atr, slPct = sd / hi24;
  if (slPct < XB_SL_MIN || slPct > XB_SL_MAX) return null;
  let sumQv = 0;
  for (let i = n - 168; i < n; i++) sumQv += h1[i][5];
  const avgQv = sumQv / 168;
  const vs1 = avgQv > 0 ? last[5] / avgQv : null;
  const tbr1 = last[5] > 0 ? last[6] / last[5] : null;
  const rng = last[2] - last[3];
  const br1 = rng > 0 ? (last[4] - last[1]) / rng : null;
  return { stage: 'sqz', level: hi24, trigger: hi24, sl: hi24 - sd, tp: hi24 + 2 * sd, atr, vs1, tbr1, br1, avgQv168: avgQv > 0 ? avgQv : null };
}

/** Latest settled funding rate for one symbol (fail-closed: null if unavailable or older than 12h). */
async function settledFunding(sym: string, now: number): Promise<number | null> {
  try {
    const rows: any[] = await get(`${FAPI}/fundingRate?symbol=${sym}&limit=1`);
    if (!Array.isArray(rows) || !rows.length) return null;
    const t = Number(rows[0].fundingTime), r = Number(rows[0].fundingRate);
    if (!Number.isFinite(t) || !Number.isFinite(r) || now - t > 12 * H1) return null;
    return r;
  } catch {
    return null;
  }
}

export async function buildRadar(now: number, enabled: { xs: boolean; xb: boolean; l8?: boolean; cf?: boolean }): Promise<RadarData> {
  DEADLINE = now + 45_000; TRIED = 0; FAILED = 0;
  const bar = radarBar(now);
  const [info, tick, premRaw, btcH1] = await Promise.all([
    get(`${FAPI}/exchangeInfo`).catch(() => null),
    get(`${FAPI}/ticker/24hr`).catch(() => [] as any[]),
    get(`${FAPI}/premiumIndex`).catch(() => [] as any[]),
    klines('BTCUSDT', '1h', 260, now).catch(() => [] as K[]),
  ]);
  const trading = new Set<string>();
  for (const s of info?.symbols ?? []) if (s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING') trading.add(s.symbol);
  const ok = (s: string) => !trading.size || trading.has(s);

  const premMap = new Map<string, number>();
  if (Array.isArray(premRaw)) {
    for (const p of premRaw) {
      const r = Number(p?.lastFundingRate);
      if (p?.symbol && Number.isFinite(r)) premMap.set(String(p.symbol), r);
    }
  }

  const btcDrop = btcH1.length >= 25 ? btcH1[btcH1.length - 1][4] / btcH1[btcH1.length - 25][4] - 1 : null;
  const btcRef24 = btcH1.length >= 24 ? btcH1[btcH1.length - 24][4] : null;
  const btcRet4 = btcH1.length >= 5 ? btcH1[btcH1.length - 1][4] / btcH1[btcH1.length - 5][4] - 1 : null;
  const btcRef4 = btcH1.length >= 4 ? btcH1[btcH1.length - 4][4] : null;
  const btcClose = btcH1.length >= 1 ? btcH1[btcH1.length - 1][4] : null;
  const btcCloses = btcH1.length >= 60 ? btcH1.map((r) => r[4]) : null;
  const btcEma20 = btcCloses ? emaLast(btcCloses, 20) : null;
  const btcEma50 = btcCloses ? emaLast(btcCloses, 50) : null;
  const btcUp = btcRet4 != null && btcRet4 > 0 && btcClose != null && btcEma20 != null && btcClose > btcEma20;

  const tickList: any[] = Array.isArray(tick) ? tick : [];
  const items: RadarBase[] = [];

  if (enabled.xs) {
    const cand: string[] = tickList
      .filter((t: any) => ok(t.symbol) && t.symbol.endsWith('USDT') && t.symbol !== 'BTCUSDT' && !NOT_COINS.has(t.symbol) && Number(t.quoteVolume) >= 0.25 * XS_MIN_VOL)
      .sort((a: any, b: any) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, 100)
      .map((t: any) => String(t.symbol));
    await pool(cand, 8, async (sym) => {
      const d1 = await klines(sym, '1d', 300, now);
      if (d1.length < 60 || vol30(d1) < XS_MIN_VOL) return;
      if (!(d1[d1.length - 1][4] < emaLast(d1.map((r) => r[4]), 50))) return;
      const h1 = await klines(sym, '1h', 499, now);
      // Exclude the last 3 closed H1 bars (they form the first 3 hours of the upcoming signal H4 candle),
      // so donLevel(h4, h4.length) and ATR14 match the exact rolling-H4 phase the bot will evaluate at the next H1 close.
      const h4 = rollH4FromH1(h1.length > 3 ? h1.slice(0, -3) : h1);
      const c = xsCandidate(h4);
      if (!c) return;
      const form = h1.length >= 3 ? h1.slice(-3) : [];
      const h4Open = form.length === 3 ? form[0][1] : null;
      const h4Hi3 = form.length === 3 ? Math.max(form[0][2], form[1][2], form[2][2]) : null;
      const h4Lo3 = form.length === 3 ? Math.min(form[0][3], form[1][3], form[2][3]) : null;
      const fundSet = await settledFunding(sym, now);
      const fundCur = premMap.has(sym) ? (premMap.get(sym) as number) : null;
      const fundOk = fundSet != null && fundCur != null && fundSet >= 0 && fundCur >= 0;
      items.push({
        sym, strat: 'xs', side: 'SELL', level: c.level, trigger: c.trigger, sl: c.sl, tp: c.tp, atr: c.atr,
        note: `Direct SELL jebol low 6 candle H4 (body ≥ ${String(XS_BODY).replace('.', ',')} ATR) · SL 1,4 ATR · Pure 1:2`,
        stage: 'near', fundSet, fundCur, fundOk, h4Open, h4Hi3, h4Lo3,
      });
    });
  }

  if (enabled.xb) {
    // Pre-filter SQZ-A candidates with funding <= +0.015% (already negative or near flip) so scan finishes well within deadline
    const candB: string[] = tickList
      .filter((t: any) => ok(t.symbol) && t.symbol.endsWith('USDT') && t.symbol !== 'BTCUSDT' && !NOT_COINS.has(t.symbol) && Number(t.quoteVolume) >= 0.25 * MIN_VOL)
      .filter((t: any) => !premMap.size || (premMap.get(t.symbol) ?? 1) <= 0.00015)
      .sort((a: any, b: any) => Number(b.quoteVolume) - Number(a.quoteVolume))
      .slice(0, 90)
      .map((t: any) => String(t.symbol));
    await pool(candB, 8, async (sym) => {
      const d1 = await klines(sym, '1d', 60, now);
      if (d1.length < 31 || vol30(d1) < MIN_VOL) return;
      if (!(d1[d1.length - 1][4] > emaLast(d1.map((r) => r[4]), 20))) return;
      const h1 = await klines7(sym, '1h', 180, now);
      const c = sqzCandidate(h1);
      if (!c) return;
      const fundSet = await settledFunding(sym, now);
      const fundCur = premMap.has(sym) ? (premMap.get(sym) as number) : null;
      const fundOk = fundSet != null && fundCur != null && fundSet <= 0 && fundCur <= 0;
      items.push({
        sym, strat: 'xb', side: 'BUY', level: c.level, trigger: c.trigger, sl: c.sl, tp: c.tp, atr: c.atr,
        note: 'Direct BUY break high 24 jam · body ≥ 45% · vol ≥ 1,5× · TBR ≥ 53% · funding ≤ 0 · SL 2,0 ATR · Pure 1:2',
        stage: 'sqz', fundSet, fundCur, fundOk, vs1: c.vs1, tbr1: c.tbr1, br1: c.br1, avgQv168: c.avgQv168,
      });
    });
  }

  if (!btcH1.length && (enabled.xs || enabled.xb)) FAILED += 5;
  return {
    v: RADAR_VERSION, bar, builtAt: Date.now(), btcDrop, btcRef24, btcRet4, btcRef4, btcClose, btcEma20, btcEma50, btcUp,
    xb: enabled.xb, l8: false, cf: enabled.cf !== false, items, tried: TRIED, failed: FAILED,
  };
}

/** SuperTrend+ trend of the last closed candle (kept exported for unit tests & legacy compatibility) */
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

/** BTC top-trader position L/S (kept 30 s) */
let CF: { at: number; top: number | null } = { at: 0, top: null };
async function confirmLive(now: number): Promise<{ top: number | null }> {
  if (CF.at && now - CF.at < 30_000) return { top: CF.top };
  let top = CF.top;
  try {
    const rows: any[] = await get(`${FD}/topLongShortPositionRatio?symbol=BTCUSDT&period=5m&limit=2`);
    const vals = rows.map((r) => Number(r.longShortRatio)).filter((x) => Number.isFinite(x) && x > 0);
    if (vals.length) top = vals[vals.length - 1];
  } catch { /* keep last value */ }
  CF = { at: now, top };
  return { top };
}

let PX: { at: number; px: Record<string, number> } = { at: 0, px: {} };
let PREM: { at: number; map: Record<string, number> } = { at: 0, map: {} };

export interface ObRadar { at: number; hold?: boolean; err?: string; items: Array<{ sym: string; side: 1 | -1; top: number; bot: number; entry: number; sl: number; tp: number; st: 'l' | 'h' | 'w' | 'x'; bos: number; why?: string }> }

export async function radarView(data: RadarData, now: number, ob?: ObRadar | null) {
  let px: Record<string, number> = PX.px;
  let prem: Record<string, number> = PREM.map;
  const needPx = !PX.at || now - PX.at >= 15_000;
  const needPrem = !PREM.at || now - PREM.at >= 15_000;

  const [pxRes, premRes, cf] = await Promise.all([
    needPx ? fetch(`${FAPI}/ticker/price`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
    needPrem ? fetch(`${FAPI}/premiumIndex`, { cache: 'no-store', signal: AbortSignal.timeout(4000) }).then((r) => (r.ok ? r.json() : null)).catch(() => null) : Promise.resolve(null),
    confirmLive(now).catch(() => ({ top: CF.top })),
  ]);

  if (Array.isArray(pxRes)) {
    const next: Record<string, number> = {};
    for (const t of pxRes) next[t.symbol] = Number(t.price);
    PX = { at: now, px: next };
    px = next;
  } else if (now - PX.at >= 600_000) {
    px = {};
  }

  if (Array.isArray(premRes)) {
    const next: Record<string, number> = {};
    for (const p of premRes) {
      const r = Number(p?.lastFundingRate);
      if (p?.symbol && Number.isFinite(r)) next[String(p.symbol)] = r;
    }
    PREM = { at: now, map: next };
    prem = next;
  }

  const liveBtc = px['BTCUSDT'];
  const btcDrop = liveBtc != null && data.btcRef24 ? liveBtc / data.btcRef24 - 1 : data.btcDrop;
  const btcRet4 = liveBtc != null && data.btcRef4 ? liveBtc / data.btcRef4 - 1 : (data.btcRet4 ?? null);
  const btcEma50Live = liveBtc != null && data.btcEma50 != null ? (2 / 51) * liveBtc + (49 / 51) * data.btcEma50 : (data.btcEma50 ?? null);
  const btcEma20Live = liveBtc != null && data.btcEma20 != null ? (2 / 21) * liveBtc + (19 / 21) * data.btcEma20 : (data.btcEma20 ?? null);
  const btcDistEma50 = liveBtc != null && btcEma50Live ? liveBtc / btcEma50Live - 1 : (data.btcClose != null && data.btcEma50 ? data.btcClose / data.btcEma50 - 1 : null);
  const btcDistEma20 = liveBtc != null && btcEma20Live ? liveBtc / btcEma20Live - 1 : (data.btcClose != null && data.btcEma20 ? data.btcClose / data.btcEma20 - 1 : null);
  const btcUp = btcRet4 != null ? (btcRet4 > 0 && (btcDistEma20 == null || btcDistEma20 > 0)) : data.btcUp;

  const cfOn = data.cf !== false;
  const topHeld = cfOn && cf.top != null && cf.top < TOP_MIN;
  const btcE50Held = btcDistEma50 != null && btcDistEma50 >= 0;
  const btc4Held = btcRet4 != null && btcRet4 <= 0;
  const btcE20Held = btcDistEma20 != null && btcDistEma20 <= 0;

  const xsOut: RadarItem[] = [];
  const xbOut: RadarItem[] = [];

  for (const b of data.items ?? []) {
    if (b.strat !== 'xs' && b.strat !== 'xb') continue;
    const price = px[b.sym] ?? null;
    const dist = radarDist(b, price);
    const liveCur = b.sym in prem ? prem[b.sym] : (b.fundCur ?? null);
    const fundSet = b.fundSet ?? null;
    const fundOk = b.strat === 'xs'
      ? (fundSet != null && liveCur != null && fundSet >= 0 && liveCur >= 0)
      : (fundSet != null && liveCur != null && fundSet <= 0 && liveCur <= 0);

    if (b.strat === 'xs') {
      if (dist != null && (dist > NEAR_XS || dist < -1.5)) continue;
      let status = dist != null && dist <= 0
        ? 'Tembus low 6 candle H4: Market SELL langsung jika H4 bergulir tutup merah ≥ 1,2 ATR'
        : 'Menuju low 6 candle H4: Market SELL langsung saat H4 bergulir tutup merah ≥ 1,2 ATR di bawahnya';
      let held: string | undefined;
      if (btcDrop != null && btcDrop < XS_BTC_DROP) held = 'Ditahan: BTC turun lebih dari 3% dalam 24 jam';
      else if (btcE50Held) held = `Ditahan: BTC H1 di atas EMA50 (${((btcDistEma50 as number) * 100 >= 0 ? '+' : '') + ((btcDistEma50 as number) * 100).toFixed(2).replace('.', ',')}%)`;
      else if (topHeld) held = `Ditahan: L/S top trader BTC ${(cf.top as number).toFixed(2).replace('.', ',')} di bawah 1,15`;
      else if (!fundOk) held = 'Ditahan: funding negatif (P12S butuh settled & berjalan ≥ 0)';
      if (held) status = held;
      const h4o = b.h4Open ?? null;
      const bodyAtr = h4o != null && price != null && b.atr > 0 ? (h4o - price) / b.atr : null;
      const hi4 = b.h4Hi3 != null && price != null ? Math.max(b.h4Hi3, price) : null;
      const lo4 = b.h4Lo3 != null && price != null ? Math.min(b.h4Lo3, price) : null;
      const br4 = h4o != null && price != null && hi4 != null && lo4 != null && hi4 > lo4 ? (h4o - price) / (hi4 - lo4) : null;
      const conf = !held && fundOk && (!cfOn || (cf.top != null && cf.top >= TOP_MIN)) && (btcDistEma50 == null || btcDistEma50 < 0);
      xsOut.push({ ...b, price, dist, fundSet, fundCur: liveCur, fundOk, bodyAtr, br4, status, held, conf });
    } else {
      if (dist != null && (dist > NEAR_XB || dist < -1.5)) continue;
      let status = dist != null && dist <= 0
        ? 'Tembus high 24 jam: Market BUY langsung jika H1 tutup hijau body ≥ 45%, vol ≥ 1,5× & TBR ≥ 53%'
        : 'Mendekati high 24 jam: Market BUY langsung saat H1 tutup tembus + body ≥ 45%, vol ≥ 1,5× & TBR ≥ 53%';
      let held: string | undefined;
      if (btc4Held) held = `Ditahan: BTC 4 jam ${(btcRet4 as number * 100).toFixed(2).replace('.', ',')}% (butuh > 0%)`;
      else if (btcE20Held) held = `Ditahan: BTC H1 di bawah EMA20 (${((btcDistEma20 as number) * 100).toFixed(2).replace('.', ',')}%)`;
      else if (!fundOk) held = 'Ditahan: funding positif (SQZ-A butuh settled & berjalan ≤ 0)';
      if (held) status = held;
      const conf = !held && fundOk && btcUp;
      xbOut.push({ ...b, price, dist, fundSet, fundCur: liveCur, fundOk, status, held, conf });
    }
  }

  xsOut.sort((a, b) => (a.dist ?? 5) - (b.dist ?? 5));
  xbOut.sort((a, b) => (a.dist ?? 5) - (b.dist ?? 5));
  const out = [...xsOut.slice(0, 12), ...xbOut.slice(0, 10)].sort((a, b) => Math.abs(a.dist ?? 5) - Math.abs(b.dist ?? 5));

  const confirm: RadarConfirm = { on: cfOn, top: cf.top, btcRet4 };
  const obInfo = ob ? { at: ob.at, n: ob.items.length, resting: ob.items.filter((s) => s.st === 'l').length, err: ob.err || undefined } : null;
  return {
    bar: data.bar, builtAt: data.builtAt, items: out, btcUp, btcDrop, btcRet4,
    btcRef24: data.btcRef24 ?? null, btcRef4: data.btcRef4 ?? null,
    btcEma20: data.btcEma20 ?? null, btcEma50: data.btcEma50 ?? null, btcDistEma20, btcDistEma50,
    confirm, l8: null, obInfo, building: false,
  };
}
