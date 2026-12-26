/**
 * Radar: coins that are CLOSE to a bot signal, read from Binance public market data with the bot's own rules
 * (public/bot/snr_bot.py 2026.12.26.1: 1 SELL P12S + 1 BUY SQZ-A, Pure 1:2 TP/SL). Nothing is traded here.
 *
 *  Liquid coins (both parts): USDT altcoin perpetuals, 30-day average >= $20M, 24 h volume >= $5M when the list is made (00:35 UTC), >= 31 daily bars.
 *  P12S Direct SELL (xs), every 15 minutes on the last 2 hours: D1 < EMA50(D1). They form one strong red candle (body >= 0.9 ATR14 of the 4-hour candles
 *                  that end at the same moment, body/range >= 0.45) that closes below the lowest low of the 24 hours before. Dual funding >= 0 (fail-closed).
 *                  Market: BTC 24h >= -5%, BTC < EMA50 on 60-minute candles, BTC top-trader L/S >= 1.15 (confirm_live), 72h spread between coins >= 4.5%.
 *                  Coin: long/short ratio of its top-trader accounts >= 2.5 (unreadable = no SELL), 4 h pause from every valid break. SL = 1.2 ATR14(H4) (1.5%..4.29%), TP = 2x SL.
 *                  At least 2 hours between two SELL entries.
 *  SQZ-A Direct BUY (xb), every 15 minutes on the last 60 minutes: D1 > EMA20(D1). They close above the high of the 6 hours before,
 *                  green body/range >= 45%, volume >= 2x the 168h mean, taker buys >= 53%, dual funding <= 0 (fail-closed),
 *                  and the price is at most 2% under the 20-day high OR the account ratio is <= 0.6 (the crowd is short).
 *                  Market: BTC > EMA20 on the same 60-minute candles, median 72h return of the coins < 7%, 72h spread between coins < 8%.
 *                  SL = 2.0 ATR14(H1) (0.4%..12%), TP = 2x SL.
 */
import { PAIR, pauseLeft, radarDist, radarShow, xbHeld, xsHeld, xsLive, type PairMarket, type XsWindow } from '../core/radar-gauge';

const FAPI = 'https://fapi.binance.com/fapi/v1';
const SPOT = 'https://data-api.binance.vision/api/v3';
const FD = 'https://fapi.binance.com/futures/data';
const M15 = 900_000, H1 = 3_600_000, H4 = 4 * H1, DAY = 86_400_000;
const NOT_COINS = new Set(['USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT']);

const MIN_VOL = 20_000_000;
const XS_WIN = 8, XS_LOW = 96, XS_M15 = 1500;          // in 15m candles: 2 hours, 24 hours, and as much history for the ATR as the bot reads
const XB_SLK = 2.0, XB_SL_MIN = 0.004, XB_SL_MAX = 0.12, XB_HIGH = 24;     // 24 candles of 15 minutes = 6 hours
const NEAR_XS = 1.0, NEAR_XB = 1.5, PAST_XS = -4, PAST_XB = -8;      // in ATR: how far before and beyond its level a coin stays on the list (the strongest breaks close far beyond it)

export const RADAR_VERSION = 17;

export type K = [number, number, number, number, number, number];   // open ms, o, h, l, c, quote volume
export type K7 = [number, number, number, number, number, number, number]; // + taker buy quote volume (r[10])
export type RadarStrat = 'xs' | 'xb' | 'l8' | 'ob';
export type RadarStage = 'near' | 'sqz' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready' | 'ob_limit' | 'ob_held';

/** per coin, rebuilt at every 15-minute close */
export interface RadarBase extends XsWindow {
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
  /** P12S at the live price: fall of the last 2 hours in ATR14(H4) and as a share of their range, stop distance (see xsLive) */
  bodyAtr?: number | null;
  br2h?: number | null;
  sd?: number | null;
  /** P12S: end (ms) of the 4-hour pause after a valid break the bot has already looked at */
  pause?: number | null;
  /** P12S: long/short ratio of the coin's top-trader accounts (the big ones) */
  big?: number | null;
  /** SQZ-A: long/short ratio of all accounts, only read when the 20-day high is far */
  ls?: number | null;
  /** SQZ-A: 20-day high, and the first 45 minutes (closed) of the hour that the next 15-minute check looks at */
  hh20?: number | null;
  win?: { o: number; hi: number; lo: number; qv: number; tb: number } | null;
}

export interface RadarItem extends RadarBase {
  /** P12S: high and low of the running 15-minute candle that starts at `t` */
  bar?: { t: number; hi: number; lo: number } | null;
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
  /** start of the 15 minutes the levels are built for; the market numbers and the short lists of coins belong to `hour`, the coin list to `daily` */
  bar: number;
  hour?: number;
  daily?: { day: number; coins: Record<string, { dn: boolean; up: boolean }> };
  market?: RadarMarket | null;
  xbBase?: SqzBase[];
  /** P12S: coins that could break their 24-hour low within the hour and whose big accounts are long enough */
  xsBase?: string[];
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

async function get(url: string, ms = 9000): Promise<any> {
  const r = await fetch(url, { cache: 'no-store', signal: AbortSignal.timeout(ms) });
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

/** Closed candles into candles of n that END at the last one (same as the bot's roll_m15). With `step` (ms) only the unbroken run at the end counts. */
export function rollK(k: K[], n: number, step?: number): K[] {
  let i = step ? k.length - 1 : 0;
  while (i > 0 && k[i][0] - k[i - 1][0] === step) i--;
  const m = k.slice(Math.max(0, i)), out: K[] = [];
  for (let j = m.length % n; j < m.length; j += n) {
    const g = m.slice(j, j + n);
    out.push([g[0][0], g[0][1], hiOf(g), loOf(g), g[n - 1][4], g.reduce((s, r) => s + r[5], 0)]);
  }
  return out;
}
const hiOf = (k: K[]) => Math.max(...k.map((r) => r[2])), loOf = (k: K[]) => Math.min(...k.map((r) => r[3]));

/** value at share q of the list, linear between neighbours (same as the bot's quantile) */
export function quantile(v: number[], q: number): number {
  const s = [...v].sort((a, b) => a - b), x = q * (s.length - 1), i = Math.floor(x);
  return i + 1 < s.length ? s[i] + (x - i) * (s[i + 1] - s[i]) : s[s.length - 1];
}

const vol30 = (d1: K[]) => d1.slice(-30).reduce((s, r) => s + r[5], 0) / Math.min(30, d1.length);

/** Both parts are checked at every 15-minute close. */
export const radarBar = (now: number) => Math.floor(now / M15) * M15;

/** Are the 2 hours that end with the last closed 15m candle a P12S break? Same rule as x1s_signal in snr_bot.py. */
export function xsSignal(m15: K[]): { level: number; atr: number; body: number } | null {
  const w = m15.slice(-XS_WIN), past = m15.slice(-XS_WIN - XS_LOW, -XS_WIN);
  if (w.length < XS_WIN || !past.length) return null;
  const o = w[0][1], c = w[XS_WIN - 1][4], hi = hiOf(w), lo = loOf(w), level = loOf(past);
  if (!(o > c && hi > lo && (o - c) / (hi - lo) >= PAIR.br2h && c < level)) return null;
  const h4 = rollK(m15, 16, M15);
  if (h4.length < 30) return null;
  const atr = wilderSeries(h4, 14)[h4.length - 1];
  return atr > 0 && o - c >= PAIR.body2h * atr ? { level, atr, body: (o - c) / atr } : null;
}

/** End of the coin's 4-hour pause, null when it is free at the next check. The bot starts the pause at every valid break while BTC allows a SELL,
 *  also when funding, the coin's ratio or a sleepy market then say no (but not when the stop would be too wide). Looks at the checks of the last 24 hours. */
export function xsPause(m15: K[], btcOk: (end: number) => boolean): number | null {
  if (!m15.length) return null;
  const last = m15[m15.length - 1][0] + M15;
  let until = 0;
  for (let n = Math.max(XS_WIN, m15.length - 96); n <= m15.length; n++) {
    const end = m15[n - 1][0] + M15;
    if (end < until) continue;
    const s = xsSignal(m15.slice(0, n));
    if (s && (PAIR.slk * s.atr) / m15[n - 1][4] <= PAIR.slMax && btcOk(end)) until = end + PAIR.cdH.xs * H1;
  }
  return until > last + M15 ? until : null;
}

/** P12S at the next 15-minute check: 7 of the 8 candles of its 2 hours and 15 quarters of its 4-hour candle are closed; ATR, SL and TP as if it closed at the last price. */
export function xsNext(m15: K[]) {
  const n = m15.length, past4 = rollK(m15.slice(0, 1 - 16), 16, M15);
  if (past4.length < 29 || m15[n - 1][0] - m15[n - 16][0] !== 15 * M15) return null;      // with the running one: 30 four-hour candles, as many as the bot asks for
  const w = m15.slice(1 - XS_WIN), q = m15.slice(1 - 16), prev = past4[past4.length - 1], close = m15[n - 1][4];
  const level = loOf(m15.slice(1 - XS_WIN - XS_LOW, 1 - XS_WIN));
  const win: Required<XsWindow> = { w2: { o: w[0][1], hi: hiOf(w), lo: loOf(w) }, h4: { a: wilderSeries(past4, 14)[past4.length - 1], pc: prev[4], hi: hiOf(q), lo: loOf(q) } };
  const l = xsLive(win, close);
  if (l.sd == null || !(level > 0)) return null;
  const atr = (l.sd * close) / PAIR.slk, sd = PAIR.slk * atr;
  if ((close - level) / atr > 2.5 || sd / level < 0.8 * PAIR.slMin || sd / level > 1.03 * PAIR.slMax) return null;      // the live price decides at the edges (xsHeld); the breaking candle itself makes the ATR larger
  return { stage: 'near' as RadarStage, level, trigger: level, sl: level + sd, tp: level - 2 * sd, atr, ...win };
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

/** `prev` = the last saved radar: its coin list is kept for the day, its short lists and market numbers for the hour. */
export async function buildRadar(now: number, enabled: { xs: boolean; xb: boolean; cf?: boolean }, prev: RadarData | null = null): Promise<RadarData> {
  DEADLINE = now + 45_000; TRIED = 0; FAILED = 0;
  const bar = radarBar(now), hour = Math.floor(now / H1) * H1, day = Math.floor((now - 35 * 60_000) / DAY);   // the bot refreshes its coin list at 00:35 UTC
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

  // BTC on 60-minute candles in step with a check that ends at `end` (both parts). As in the bot: only the unbroken run up to the newest candle, at least 100 whole hours, else unreadable
  let b0 = btc.length - 1;
  while (b0 > 0 && btc[b0][0] - btc[b0 - 1][0] === M15) b0--;
  const btcRun = btc.length && btc[btc.length - 1][0] + M15 === bar ? btc.slice(b0) : [];
  const btcAt = (end: number) => btcRun.filter((r, i) => i >= 3 && r[0] + M15 <= end && (end - r[0] - M15) % H1 === 0).map((r) => r[4]);
  const btcOk = (end: number) => { const c = btcAt(end), n = c.length; return n >= 100 && c[n - 1] < emaLast(c, 50) && c[n - 1] / c[n - 25] - 1 >= PAIR.btc24; };
  const cQ = btcAt(bar + M15 - H1), nQ = cQ.length, btcRead = nQ >= 99;      // the next check ends 15 minutes after `bar`; its own 60-minute candle is still open
  const btcDrop = btcRead ? cQ[nQ - 1] / cQ[nQ - 25] - 1 : null, btcRef24 = btcRead ? cQ[nQ - 24] : null;
  const btcEma50 = btcRead ? emaLast(cQ, 50) : null, btcEma20 = btcRead ? emaLast(cQ, 20) : null;

  let daily = old?.daily?.day === day ? old.daily : null;
  if (!daily) {
    const failed0 = FAILED;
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
    // a list with holes is not kept for the day: yesterday's (or this one, when there is none) serves until the next check
    const whole = Object.keys(coins).length > 0 && FAILED - failed0 <= 0.2 * cand.length;
    daily = whole ? { day, coins } : old?.daily && Object.keys(old.daily.coins).length ? old.daily : { day: -1, coins };
  }

  const same = old && old.market && old.hour === hour && old.daily?.day === day && old.xs === enabled.xs && old.xb === enabled.xb ? old : null;
  let market = same?.market ?? null, xbBase = same?.xbBase ?? [], xsBase = same?.xsBase ?? [];
  const items: RadarBase[] = [];
  if (!same) {
    const coins = daily.coins, syms = Object.keys(coins), r72: number[] = [];
    await pool(syms, 8, async (sym) => {
      const h1 = await klines7(sym, '1h', 499, now), n = h1.length, last = h1[n - 1];
      if (!n || last[0] + H1 !== hour) return;
      const back = h1.find((r) => r[0] === last[0] - 72 * H1);      // by time, as the bot: one missing candle must not blind the market numbers for 3 days
      if (back && back[4] > 0) r72.push(last[4] / back[4] - 1);
      if (enabled.xb && coins[sym].up) { const b = sqzBase(sym, h1); if (b) xbBase.push(b); }
      if (!enabled.xs || !coins[sym].dn) return;
      const h4 = rollK(h1 as unknown as K[], 4), a = h4.length >= 30 ? wilderSeries(h4, 14)[h4.length - 1] : 0, sd = (PAIR.slk * a) / last[4];
      if (!(a > 0) || (last[4] - loOf(h1.slice(-24) as unknown as K[])) / a > 4 || sd < 0.7 * PAIR.slMin || sd > 1.2 * PAIR.slMax) return;      // cannot give a signal within the hour
      const big = await accountRatio(sym, now, true);
      if (big == null || big >= PAIR.bigShow) xsBase.push(sym);      // most coins stay out here: the ratio moves slowly
    });
    market = r72.length >= 30 && r72.length >= 0.7 * syms.length ? { median: quantile(r72, 0.5), spread: quantile(r72, 0.75) - quantile(r72, 0.25), n: r72.length } : null;
  }

  if (enabled.xs) await pool(xsBase, 8, async (sym) => {
    const m15 = await klines(sym, '15m', XS_M15, now);
    if (!m15.length || m15[m15.length - 1][0] + M15 !== bar) return;
    const c = xsNext(m15);
    if (!c) return;
    items.push({
      sym, strat: 'xs', side: 'SELL', ...c, pause: xsPause(m15, btcOk),
      note: 'Direct SELL jebol low 24 jam, dicek tiap 15 menit · turun 2 jam ≥ 0,9 ATR · SL 1,2 ATR · Pure 1:2',
      ...(await funding(sym, 1)), big: await accountRatio(sym, now, true),
    });
  });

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
    v: RADAR_VERSION, bar, hour, daily, market, xbBase, xsBase, builtAt: Date.now(), btcDrop, btcRef24, btcClose: btc.length ? btc[btc.length - 1][4] : null, btcEma20, btcEma50,
    xs: enabled.xs, xb: enabled.xb, cf: enabled.cf !== false, items, tried: TRIED,
    failed: btcRead ? FAILED : TRIED + 5,      // without BTC both sides are held: the last good radar stays and the next try comes sooner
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

/** High and low of the running 15-minute candle of a coin (kept 15 s): its wicks count in the fall and in the ATR. null = not readable, then only the live price counts. */
type Bar = NonNullable<RadarItem['bar']>;
const BARS = new Map<string, { at: number; bar: Bar | null }>();
async function runningBar(sym: string, now: number): Promise<Bar | null> {
  const c = BARS.get(sym);
  if (c && now - c.at < 15_000) return c.bar;
  const r = await get(`${FAPI}/klines?symbol=${sym}&interval=15m&limit=1`, 3000).then((x) => x?.[0]).catch(() => null);
  const bar = Number(r?.[2]) > 0 && Number(r?.[3]) > 0 ? { t: Number(r[0]), hi: Number(r[2]), lo: Number(r[3]) } : null;
  BARS.set(sym, { at: now, bar });
  return bar;
}

const PAUSED = 'Cooldown aktif';
/** coins the bot may trade first, then the held ones, coins on pause last; inside each group the strongest break first */
const byChance = (a: RadarItem, b: RadarItem) => {
  const rank = (x: RadarItem) => (!x.held ? 0 : x.held === PAUSED ? 2 : 1);
  return rank(a) - rank(b) || (a.dist ?? 5) - (b.dist ?? 5);
};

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
      if (dist != null && (dist > NEAR_XS || dist < PAST_XS)) continue;
      const paused = !!b.pause && pauseLeft(b.pause - PAIR.cdH.xs * H1, PAIR.cdH.xs, now) > 0;
      // a stop that is still too tight does not hold a coin here: the wick of the running candle can widen it, that is looked at below
      const l = xsLive(b, price), held = paused ? PAUSED : xsHeld(m, fundOk, b.big ?? null, l.sd && Math.max(l.sd, PAIR.slMin));
      xsOut.push({ ...b, ...l, price, dist, fundSet, fundCur: liveCur, fundOk, status: held ?? '', held, conf: false });
    } else {
      if (dist != null && (dist > NEAR_XB || dist < PAST_XB)) continue;
      let status = dist != null && dist < 0
        ? 'Tembus high 6 jam: Market BUY langsung jika 60 menit terakhir tutup hijau (body ≥ 45%), volume ≥ 2× & pembeli ≥ 53%'
        : 'Mendekati high 6 jam: Market BUY langsung saat 60 menit terakhir tutup di atasnya + body ≥ 45%, volume ≥ 2× & pembeli ≥ 53%';
      const held = xbHeld(m, b, price, fundOk);
      if (held) status = held;
      xbOut.push({ ...b, price, dist, fundSet, fundCur: liveCur, fundOk, status, held, conf: !held && price != null });
    }
  }

  const xsTop = xsOut.sort(byChance).slice(0, 12), xbTop = xbOut.sort(byChance).slice(0, 10);
  await Promise.all(xsTop.map(async (x) => {
    if (x.held) return;
    const r = radarShow(x) ? await runningBar(x.sym, now) : null, bar = r?.t === data.bar ? r : undefined;      // else the levels belong to another candle
    const l = xsLive(x, x.price, bar), held = xsHeld(m, x.fundOk, x.big ?? null, l.sd);
    const status = held ?? (x.dist != null && x.dist < 0
      ? 'Tembus low 24 jam: Market SELL saat candle 15 menit tutup jika 2 jam terakhir turun ≥ 0,9 ATR'
      : 'Menuju low 24 jam: Market SELL saat candle 15 menit tutup di bawahnya dan 2 jam terakhir turun ≥ 0,9 ATR');
    Object.assign(x, l, { bar, held, status, conf: !held });
  }));
  const out = [...xsTop, ...xbTop].sort((a, b) => Math.abs(a.dist ?? 5) - Math.abs(b.dist ?? 5));

  const confirm: RadarConfirm = { on: cfOn, top: cf.top };
  const obInfo = ob ? { at: ob.at, n: ob.items.length, resting: ob.items.filter((s) => s.st === 'l').length, err: ob.err || undefined } : null;
  return {
    bar: data.bar, builtAt: data.builtAt, items: out, btcDrop, btcRef24: data.btcRef24 ?? null,
    btcEma20: data.btcEma20 ?? null, btcEma50: data.btcEma50 ?? null, btcDistEma20, btcDistEma50, market: data.market ?? null,
    confirm, l8: null, obInfo, building: false,
  };
}
