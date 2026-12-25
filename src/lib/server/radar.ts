/**
 * Radar: coins that are CLOSE to a bot signal, read from Binance public market data with the bot's own rules
 * (public/bot/snr_bot.py 2026.12.25.2: 1 SELL P12S + 1 BUY SQZ-A, Pure 1:2 TP/SL). Nothing is traded here.
 *
 *  Liquid coins (both parts): USDT altcoin perpetuals, 30-day average >= $20M, 24 h volume >= $5M when the list is made (00:30 UTC), >= 31 daily bars.
 *  P12S Direct SELL (xs), every H1 close: D1 < EMA50(D1). A strong red rolling-H4 candle (body >= 1.2 ATR14(H4), body/range >= 0.45)
 *                  closes below the lowest low of the previous 6 rolling-H4 candles. Dual funding >= 0 (fail-closed).
 *                  Market: BTC 24h >= -5%, BTC H1 < EMA50(H1), BTC top-trader L/S >= 1.15 (confirm_live), 72h spread between coins >= 4.5%.
 *                  Coin: long/short ratio of its top-trader accounts >= 2.5 (unreadable = no SELL). SL = 1.2 ATR14(H4) (1.5%..4.29%), TP = 2x SL.
 *  SQZ-A Direct BUY (xb), every 15 minutes on the last 60 minutes: D1 > EMA20(D1). They close above the high of the 6 hours before,
 *                  green body/range >= 45%, volume >= 2x the 168h mean, taker buys >= 53%, dual funding <= 0 (fail-closed),
 *                  and the price is at most 2% under the 20-day high OR the account ratio is <= 0.6 (the crowd is short).
 *                  Market: BTC > EMA20 on the same 60-minute candles, median 72h return of the coins < 7%, 72h spread between coins < 8%.
 *                  SL = 2.0 ATR14(H1) (0.4%..12%), TP = 2x SL.
 */
import { PAIR, radarDist, xbHeld, xsHeld, type PairMarket } from '../core/radar-gauge';

const FAPI = 'https://fapi.binance.com/fapi/v1';
const SPOT = 'https://data-api.binance.vision/api/v3';
const FD = 'https://fapi.binance.com/futures/data';
const M15 = 900_000, H1 = 3_600_000, H4 = 4 * H1, DAY = 86_400_000;
const NOT_COINS = new Set(['USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT']);

const MIN_VOL = 20_000_000;
const XS_SLK = 1.2, XS_SL_MIN = 0.015, XS_SL_MAX = 0.05 * 1.2 / 1.4, XS_DON = 6;
const XB_SLK = 2.0, XB_SL_MIN = 0.004, XB_SL_MAX = 0.12, XB_HIGH = 24;     // 24 candles of 15 minutes = 6 hours
const NEAR_XS = 1.0, NEAR_XB = 1.5;

export const RADAR_VERSION = 16;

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
  /** P12S: long/short ratio of the coin's top-trader accounts (the big ones) */
  big?: number | null;
  /** SQZ-A: long/short ratio of all accounts, only read when the 20-day high is far */
  ls?: number | null;
  /** SQZ-A: 20-day high, and the first 45 minutes (closed) of the hour that the next 15-minute check looks at */
  hh20?: number | null;
  win?: { o: number; hi: number; lo: number; qv: number; tb: number } | null;
}

export interface RadarItem extends RadarBase {
  price: number | null;
  dist: number | null;
  status: string;
  held?: string;
  conf?: boolean;
}

/** live state of the orderflow filter shown above the coin list */
export interface RadarConfirm { on: boolean; top: number | null }

export interface RadarL8 { on: boolean; br2: number | null; div: number | null; ready: boolean }

export interface RadarMarket { median: number; spread: number; n: number }
/** SQZ-A, per coin and hour: what the 15-minute check needs besides the newest candles */
export interface SqzBase { sym: string; hh20: number | null; atr: number; qv168: number }

export interface RadarData {
  v?: number;
  /** start of the 15 minutes the BUY levels are built for; SELL levels and the market numbers belong to `hour`, the coin list to `daily` */
  bar: number;
  hour?: number;
  daily?: { day: number; coins: Record<string, { dn: boolean; up: boolean }> };
  market?: RadarMarket | null;
  xbBase?: SqzBase[];
  builtAt: number;
  btcDrop: number | null;
  btcRef24?: number | null;
  btcClose?: number | null;
  btcEma20?: number | null;
  btcEma50?: number | null;
  xs?: boolean;
  xb?: boolean;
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

/** value at share q of the list, linear between neighbours (same as the bot's quantile) */
export function quantile(v: number[], q: number): number {
  const s = [...v].sort((a, b) => a - b), x = q * (s.length - 1), i = Math.floor(x);
  return i + 1 < s.length ? s[i] + (x - i) * (s[i + 1] - s[i]) : s[s.length - 1];
}

const vol30 = (d1: K[]) => d1.slice(-30).reduce((s, r) => s + r[5], 0) / Math.min(30, d1.length);

/** SQZ-A is checked at every 15-minute close (P12S at the full hours among them). */
export const radarBar = (now: number) => Math.floor(now / M15) * M15;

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
  if (!(c > 0 && rng > 0 && o > c && (o - c) / rng >= PAIR.br4)) return null;
  if (!(a4[k] > 0 && o - c >= PAIR.body4 * a4[k])) return null;
  const lv = donLevel(h4, k);
  if (c < lv) return { k, breakCloseMs: h4[k][0] + H4, level: lv, atr: a4[k], lastClose: c };
  return null;
}

/** P12S Direct candidate: approaching the 6-candle rolling H4 low (SL = 1.2 ATR, 1.5%..4.29%, Pure 1:2, NO retest). */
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

/** SQZ-A, once per hour from closed H1 candles: 20-day high (null = younger than 20 days), ATR14, 168 h average volume */
export function sqzBase(sym: string, h1: K7[]): SqzBase | null {
  const n = h1.length;
  if (n < 168) return null;
  const atr = wilderSeries(h1, 14)[n - 1];
  let hh = 0, qv = 0;
  for (let i = Math.max(0, n - 480); i < n; i++) hh = Math.max(hh, h1[i][2]);
  for (let i = n - 168; i < n; i++) qv += h1[i][5];
  return atr > 0 && qv > 0 ? { sym, hh20: n >= 480 ? hh : null, atr, qv168: qv / 168 } : null;
}

/** SQZ-A Direct BUY candidate at the next 15-minute check: the 60 minutes that end there (45 of them closed in `win`) against the high of the
 *  6 hours before (SL = 2.0 ATR H1, 0.4%..12%, Pure 1:2). vs1 / tbr1 / br1 = the last 60 closed minutes, as the bot saw them at its last check. */
export function sqzCandidate(m15: K7[], b: SqzBase) {
  const n = m15.length;
  if (n < XB_HIGH + 3 || m15[n - 1][0] - m15[n - XB_HIGH - 3][0] !== (XB_HIGH + 2) * M15) return null;
  const w = m15.slice(-3), close = m15[n - 1][4], before = m15.slice(-XB_HIGH - 3, -3);
  const level = Math.max(...before.map((r) => r[2]));
  if (!(level > 0) || (level - close) / b.atr > 2.5) return null;
  const sd = XB_SLK * b.atr, slPct = sd / level;
  if (slPct < XB_SL_MIN || slPct > XB_SL_MAX) return null;
  const join = (k: K7[]) => ({ o: k[0][1], hi: Math.max(...k.map((r) => r[2])), lo: Math.min(...k.map((r) => r[3])), qv: k.reduce((s, r) => s + r[5], 0), tb: k.reduce((s, r) => s + r[6], 0) });
  const l = join(m15.slice(-4)), rng = l.hi - l.lo;
  return {
    stage: 'sqz' as RadarStage, level, trigger: level, sl: level - sd, tp: level + 2 * sd, atr: b.atr, win: join(w), avgQv168: b.qv168,
    vs1: l.qv / b.qv168, tbr1: l.qv > 0 ? l.tb / l.qv : null, br1: rng > 0 ? (close - l.o) / rng : null,
  };
}

/** long/short ratio of all accounts on one coin, or of its top-trader accounts (null = unreadable or older than an hour, as in the bot) */
async function accountRatio(sym: string, now: number, top = false): Promise<number | null> {
  try {
    const r = (await get(`${FD}/${top ? 'top' : 'global'}LongShortAccountRatio?symbol=${sym}&period=5m&limit=1`))?.[0], v = Number(r?.longShortRatio);
    return v > 0 && v < Infinity && now - Number(r.timestamp) <= H1 ? v : null;
  } catch { return null; }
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

/** `prev` = the last saved radar: its coin list is kept for the day, its SELL levels and market numbers for the hour. */
export async function buildRadar(now: number, enabled: { xs: boolean; xb: boolean; cf?: boolean }, prev: RadarData | null = null): Promise<RadarData> {
  DEADLINE = now + 45_000; TRIED = 0; FAILED = 0;
  const bar = radarBar(now), hour = Math.floor(now / H1) * H1, day = Math.floor((now - 30 * 60_000) / DAY);   // the bot refreshes its coin list at 00:30 UTC
  const old = prev?.v === RADAR_VERSION ? prev : null;
  const [premRaw, btc] = await Promise.all([
    get(`${FAPI}/premiumIndex`).catch(() => [] as any[]),
    klines('BTCUSDT', '15m', 1000, now).catch(() => [] as K[]),
  ]);
  const prem = new Map<string, number>();
  if (Array.isArray(premRaw)) for (const p of premRaw) { const r = Number(p?.lastFundingRate); if (p?.symbol && Number.isFinite(r)) prem.set(String(p.symbol), r); }
  const funding = async (sym: string, sign: 1 | -1) => {
    const fundSet = await settledFunding(sym, now), fundCur = prem.get(sym) ?? null;
    return { fundSet, fundCur, fundOk: fundSet != null && fundCur != null && sign * fundSet >= 0 && sign * fundCur >= 0 };
  };

  // BTC: H1 closes at the full hours (P12S), and 60-minute closes in step with the next 15-minute check (SQZ-A)
  const at = (end: number) => btc.filter((r) => r[0] + M15 <= end && (end - r[0] - M15) % H1 === 0).map((r) => r[4]);
  const cH = at(hour), cQ = at(bar + M15 - H1), nH = cH.length;
  const btcDrop = nH >= 25 ? cH[nH - 1] / cH[nH - 25] - 1 : null, btcRef24 = nH >= 24 ? cH[nH - 24] : null;
  const btcEma50 = nH >= 60 ? emaLast(cH, 50) : null, btcEma20 = cQ.length >= 60 ? emaLast(cQ, 20) : null;
  if (!btc.length) FAILED += 5;

  let daily = old?.daily?.day === day ? old.daily : null;
  if (!daily) {
    const [info, tick] = await Promise.all([get(`${FAPI}/exchangeInfo`).catch(() => null), get(`${FAPI}/ticker/24hr`).catch(() => [] as any[])]);
    const trading = new Set<string>();
    for (const s of info?.symbols ?? []) if (s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING' && (s.underlyingType ?? 'COIN') === 'COIN'
      && !(Number(s.deliveryDate) > 0 && Number(s.deliveryDate) < now + 7 * DAY)) trading.add(s.symbol);      // delisted within 7 days: the bot leaves it alone too
    const cand = (Array.isArray(tick) ? tick : []).filter((t: any) => (trading.size ? trading.has(t.symbol) : String(t.symbol).endsWith('USDT')) && t.symbol !== 'BTCUSDT' && !NOT_COINS.has(t.symbol)
      && Number(t.quoteVolume) >= 0.25 * MIN_VOL).map((t: any) => String(t.symbol));
    const coins: Record<string, { dn: boolean; up: boolean }> = {};
    if (!cand.length) FAILED += 5;
    await pool(cand, 8, async (sym) => {
      const d1 = await klines(sym, '1d', 300, now);
      if (d1.length < 31 || vol30(d1) < MIN_VOL) return;
      const cl = d1.map((r) => r[4]), c = cl[cl.length - 1];
      coins[sym] = { dn: cl.length >= 60 && c < emaLast(cl, 50), up: c > emaLast(cl, 20) };
    });
    daily = { day, coins };
  }

  const same = old && old.market && old.hour === hour && old.daily?.day === day && old.xs === enabled.xs && old.xb === enabled.xb ? old : null;
  let market = same?.market ?? null, xbBase = same?.xbBase ?? [];
  const items: RadarBase[] = same ? same.items.filter((x) => x.strat === 'xs').map((x) => ({ ...x })) : [];
  await pool([...items], 8, async (x) => { x.big = (await accountRatio(x.sym, now, true)) ?? x.big; });      // levels stay for the hour, the ratio is read again: the bot reads it at the hour
  if (!same) {
    const coins = daily.coins, syms = Object.keys(coins), r72: number[] = [];
    await pool(syms, 8, async (sym) => {
      const h1 = await klines7(sym, '1h', 499, now), n = h1.length, last = h1[n - 1];
      if (!n || last[0] + H1 !== hour) return;
      const back = h1.find((r) => r[0] === last[0] - 72 * H1);      // by time, as the bot: one missing candle must not blind the market numbers for 3 days
      if (back && back[4] > 0) r72.push(last[4] / back[4] - 1);
      if (enabled.xb && coins[sym].up) { const b = sqzBase(sym, h1); if (b) xbBase.push(b); }
      if (!enabled.xs || !coins[sym].dn) return;
      // Exclude the last 3 closed H1 bars (they form the first 3 hours of the upcoming signal H4 candle),
      // so donLevel(h4, h4.length) and ATR14 match the exact rolling-H4 phase the bot will evaluate at the next H1 close.
      const c = xsCandidate(rollH4FromH1(h1.slice(0, -3) as unknown as K[]));
      if (!c) return;
      const big = await accountRatio(sym, now, true);
      if (big != null && big < PAIR.bigShow) return;      // most coins: the ratio moves slowly, the bot will not SELL this one within the hour
      const f = h1.slice(-3);
      items.push({
        sym, strat: 'xs', side: 'SELL', level: c.level, trigger: c.trigger, sl: c.sl, tp: c.tp, atr: c.atr,
        note: 'Direct SELL jebol low 6 candle H4 (body ≥ 1,2 ATR) · SL 1,2 ATR · Pure 1:2',
        stage: 'near', ...(await funding(sym, 1)), big, h4Open: f[0][1], h4Hi3: Math.max(f[0][2], f[1][2], f[2][2]), h4Lo3: Math.min(f[0][3], f[1][3], f[2][3]),
      });
    });
    market = r72.length >= 30 && r72.length >= 0.7 * syms.length ? { median: quantile(r72, 0.5), spread: quantile(r72, 0.75) - quantile(r72, 0.25), n: r72.length } : null;
  }

  // only coins whose funding is negative or about to flip
  if (enabled.xb) await pool(xbBase.filter((b) => !prem.size || (prem.get(b.sym) ?? 1) <= 0.00015), 8, async (b) => {
    const m15 = await klines7(b.sym, '15m', XB_HIGH + 6, now);
    if (!m15.length || m15[m15.length - 1][0] + M15 !== bar) return;
    const c = sqzCandidate(m15, b);
    if (!c) return;
    const near = b.hh20 != null && c.level / b.hh20 - 1 > PAIR.near20;
    items.push({
      sym: b.sym, strat: 'xb', side: 'BUY', ...c, hh20: b.hh20,
      note: 'Direct BUY break high 6 jam, dicek tiap 15 menit · body ≥ 45% · volume ≥ 2× · pembeli ≥ 53% · funding ≤ 0 · SL 2,0 ATR · Pure 1:2',
      ...(await funding(b.sym, -1)), ls: near ? null : await accountRatio(b.sym, now),
    });
  });

  return {
    v: RADAR_VERSION, bar, hour, daily, market, xbBase, builtAt: Date.now(), btcDrop, btcRef24, btcClose: nH ? cH[nH - 1] : null, btcEma20, btcEma50,
    xs: enabled.xs, xb: enabled.xb, cf: enabled.cf !== false, items, tried: TRIED, failed: FAILED,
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

/** BTC top-trader position L/S (kept 30 s; after a failed read the last value counts for 30 minutes, as in the bot) */
let CF: { at: number; top: number | null; read: number } = { at: 0, top: null, read: 0 };
async function confirmLive(now: number): Promise<{ top: number | null }> {
  if (CF.at && now - CF.at < 30_000) return { top: CF.top };
  let { top, read } = CF;
  try {
    const rows: any[] = await get(`${FD}/topLongShortPositionRatio?symbol=BTCUSDT&period=5m&limit=2`);
    const vals = rows.map((r) => Number(r.longShortRatio)).filter((x) => Number.isFinite(x) && x > 0);
    if (vals.length) { top = vals[vals.length - 1]; read = now; }
  } catch { /* keep last value */ }
  if (now - read > 1_800_000) top = null;
  CF = { at: now, top, read };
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

  // the filters as they would be if the candle closed at the live price
  const btcPx = px['BTCUSDT'] ?? data.btcClose ?? null;
  const live = (e: number | null | undefined, n: number) => (btcPx != null && e ? btcPx / ((2 / (n + 1)) * btcPx + ((n - 1) / (n + 1)) * e) - 1 : null);
  const btcDrop = btcPx != null && data.btcRef24 ? btcPx / data.btcRef24 - 1 : data.btcDrop;
  const btcDistEma50 = live(data.btcEma50, 50), btcDistEma20 = live(data.btcEma20, 20);
  const cfOn = data.cf !== false;
  const m: PairMarket = { btcDrop, btcDistEma50, btcDistEma20, topOn: cfOn, top: cf.top, median: data.market?.median ?? null, spread: data.market?.spread ?? null };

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
      const held = xsHeld(m, fundOk, b.big ?? null);
      if (held) status = held;
      const h4o = b.h4Open ?? null;
      const bodyAtr = h4o != null && price != null && b.atr > 0 ? (h4o - price) / b.atr : null;
      const hi4 = b.h4Hi3 != null && price != null ? Math.max(b.h4Hi3, price) : null;
      const lo4 = b.h4Lo3 != null && price != null ? Math.min(b.h4Lo3, price) : null;
      const br4 = h4o != null && price != null && hi4 != null && lo4 != null && hi4 > lo4 ? (h4o - price) / (hi4 - lo4) : null;
      const conf = !held;
      xsOut.push({ ...b, price, dist, fundSet, fundCur: liveCur, fundOk, bodyAtr, br4, status, held, conf });
    } else {
      if (dist != null && (dist > NEAR_XB || dist < -1.5)) continue;
      let status = dist != null && dist <= 0
        ? 'Tembus high 6 jam: Market BUY langsung jika 60 menit terakhir tutup hijau (body ≥ 45%), volume ≥ 2× & pembeli ≥ 53%'
        : 'Mendekati high 6 jam: Market BUY langsung saat 60 menit terakhir tutup di atasnya + body ≥ 45%, volume ≥ 2× & pembeli ≥ 53%';
      const held = xbHeld(m, b, price, fundOk);
      if (held) status = held;
      const conf = !held;
      xbOut.push({ ...b, price, dist, fundSet, fundCur: liveCur, fundOk, status, held, conf });
    }
  }

  xsOut.sort((a, b) => Number(!!a.held) - Number(!!b.held) || (a.dist ?? 5) - (b.dist ?? 5));      // a coin the bot may SELL never loses its place to a held one
  xbOut.sort((a, b) => (a.dist ?? 5) - (b.dist ?? 5));
  const out = [...xsOut.slice(0, 12), ...xbOut.slice(0, 10)].sort((a, b) => Math.abs(a.dist ?? 5) - Math.abs(b.dist ?? 5));

  const confirm: RadarConfirm = { on: cfOn, top: cf.top };
  const obInfo = ob ? { at: ob.at, n: ob.items.length, resting: ob.items.filter((s) => s.st === 'l').length, err: ob.err || undefined } : null;
  return {
    bar: data.bar, builtAt: data.builtAt, items: out, btcDrop, btcRef24: data.btcRef24 ?? null,
    btcEma20: data.btcEma20 ?? null, btcEma50: data.btcEma50 ?? null, btcDistEma20, btcDistEma50, market: data.market ?? null,
    confirm, l8: null, obInfo, building: false,
  };
}
