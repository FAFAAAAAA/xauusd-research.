/**
 * Radar: coins that are CLOSE to a bot signal, read from Binance public market data with the bot's own rules
 * (public/bot/snr_bot.py 2026.12.08.1: PAIR A FINAL — P12S + P12B, Pure 1:2 TP/SL). Nothing is traded here.
 *
 *  P12S SELL (xs): liquid USDT altcoins (30 d avg >= $20 jt, non-BTC), D1 < EMA50(D1), EMA100(H4) < EMA400(H4),
 *                  unused 5-bar H4 pivot support (last 8, used once). Breaks with bearish body >= 1.2 ATR14(H4)
 *                  and body/range >= 0.45, then enters on H1 Pullback-Retest (RTx: first green H1 <= 6h,
 *                  then H1 close < green_low <= 8h). SL = 1.2 ATR14(H4) (0.4%..8.0%), Pure TP 1:2.
 *                  Anti-flush: held when BTC 24h return < -3%.
 *  P12B BUY  (xb): BTC trigger, computed live every minute: BTC D1 > EMA50(D1), H1 > EMA200(H1), next H1 close
 *                  >= (close 2 bars back) x 1.018 -> Market BUY Top-8 altcoins by RS24 vs BTC, SL 2.0 ATR(H1), Pure TP 1:2.
 */
const FAPI = 'https://fapi.binance.com/fapi/v1';
const SPOT = 'https://data-api.binance.vision/api/v3';
const H1 = 3_600_000, H4 = 4 * H1;
const NOT_COINS = new Set(['USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT']);
const PV = 5, XS_KEEP = 8, MIN_VOL = 20_000_000, NEAR = 1.0;
const XS_SLK = 1.2, XS_BODY = 1.2, XS_BR = 0.45, XS_SL_MIN = 0.004, XS_SL_MAX = 0.08, XS_BTC_DROP = -0.03;
const XS_RTX_GREEN_H = 6, XS_RTX_TRIG_H = 8;
const XB_TRIG = 0.018, XB_SLK = 2.0, XB_TOP = 8;
export const RADAR_VERSION = 6;

export type K = [number, number, number, number, number, number];   // open ms, o, h, l, c, quote volume
export type RadarStrat = 'xs' | 'xb';
export type RadarStage = 'near' | 'wait_green' | 'rtx';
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
}
export interface RadarItem extends RadarBase { price: number | null; dist: number | null; status: string }
export interface RadarData {
  v?: number;
  bar: number;
  builtAt: number;
  btcDrop: number | null;
  btcRef24?: number | null;
  btcUp: boolean;
  xb?: boolean;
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

/** unused H4 pivot supports (exact parity with snr_bot.py PV=5, X1S_KEEP=8) */
export function altSupports(h4: K[]): number[] {
  const n = h4.length, sup: Array<[number, boolean]> = [];
  for (let k = 2 * PV; k < n; k++) {
    const q = k - PV; let low = true;
    for (let j = q - PV; j <= q + PV; j++) if (h4[j][3] < h4[q][3]) { low = false; break; }
    if (low) { sup.push([h4[q][3], false]); if (sup.length > XS_KEEP) sup.shift(); }
    const c = h4[k][4];
    for (const lv of sup) if (!lv[1] && c < lv[0]) lv[1] = true;
  }
  return sup.filter((x) => !x[1]).map((x) => x[0]);
}

/** Detect if bar n-1 or n-2 of h4 just had a fresh P12S breakdown (same rule as snr_bot.py x1s_signal). */
export function xsRecentBreakdown(h4: K[]): { k: number; breakCloseMs: number; level: number; atr: number; lastClose: number } | null {
  const n = h4.length;
  if (n < 420) return null;
  const cl = h4.map((r) => r[4]);
  const e100 = emaSeries(cl, 100), e400 = emaSeries(cl, 400);
  const a4 = wilderSeries(h4, 14);
  const conf: number[] = [];
  for (let p = PV; p < n - PV; p++) {
    let low = true;
    for (let j = p - PV; j <= p + PV; j++) if (h4[j][3] < h4[p][3]) { low = false; break; }
    if (low) conf.push(p + PV);
  }
  for (let k = n - 1; k >= Math.max(400, n - 2); k--) {
    const [, o, h, l, c] = h4[k];
    const rng = h - l;
    if (!(c > 0 && rng > 0 && o > c && (o - c) / rng >= XS_BR)) continue;
    if (!(a4[k] > 0 && o - c >= XS_BODY * a4[k])) continue;
    if (!(e100[k] < e400[k])) continue;
    for (let q = 0; q < conf.length; q++) {
      const i0 = conf[q], i1 = q + XS_KEEP < conf.length ? conf[q + XS_KEEP] : n;
      if (i1 <= k || i0 > k) continue;
      const lv = h4[i0 - PV][3];
      let firstJ = -1;
      for (let j = i0; j < Math.min(i1, n); j++) {
        if (cl[j] < lv) { firstJ = j; break; }
      }
      if (firstJ === k) return { k, breakCloseMs: h4[k][0] + H4, level: lv, atr: a4[k], lastClose: cl[n - 1] };
    }
  }
  return null;
}

/** P12S candidate: either an active post-breakdown H1 RTx watch, or approaching an unused H4 support (SLmax 8%). */
export function xsCandidate(h4: K[], h1?: K[], now?: number): { stage: RadarStage; level: number; trigger: number; sl: number; tp: number; atr: number; at?: number } | null {
  const n = h4.length;
  if (n < 420) return null;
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
  const cl = h4.map((r) => r[4]);
  if (!(emaLast(cl, 100) < emaLast(cl, 400))) return null;
  const atr = wilderSeries(h4, 14)[n - 1], close = cl[n - 1];
  if (!(atr > 0) || !(close > 0)) return null;
  const below = altSupports(h4).filter((lv) => lv <= close);
  if (!below.length) return null;
  const lv = Math.max(...below);
  if ((close - lv) / atr > 3) return null;
  const sd = XS_SLK * atr, slPct = sd / lv;
  if (slPct < XS_SL_MIN || slPct > XS_SL_MAX) return null;
  return { stage: 'near', level: lv, trigger: lv, sl: lv + sd, tp: lv - 2 * sd, atr };
}

export async function buildRadar(now: number, enabled: { xs: boolean; xb: boolean }): Promise<RadarData> {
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
      if (h4.length < 420) return;
      const brk = xsRecentBreakdown(h4);
      const h1 = brk ? await klines(sym, '1h', 16, now).catch(() => [] as K[]) : undefined;
      const c = xsCandidate(h4, h1, now);
      if (!c) return;
      const note = c.stage === 'rtx'
        ? 'H1 retest aktif (RTx) · SL 1,2 ATR · Pure 1:2'
        : c.stage === 'wait_green'
          ? 'support H4 jebol · tunggu 1 candle H1 hijau (RTx)'
          : `support H4, body ≥ ${String(XS_BODY).replace('.', ',')} ATR → H1 RTx`;
      items.push({ sym, strat: 'xs', side: 'SELL', level: c.level, trigger: c.trigger, sl: c.sl, tp: c.tp, atr: c.atr, note, stage: c.stage, at: c.at });
    });
  }
  if (!btcH1.length && enabled.xs) FAILED += 5;
  return { v: RADAR_VERSION, bar, builtAt: Date.now(), btcDrop, btcRef24, btcUp, xb: enabled.xb, topRs, items, tried: TRIED, failed: FAILED };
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

let PX: { at: number; px: Record<string, number> } = { at: 0, px: {} };
/** live view: distance of the live price to each signal, near ones only, nearest first */
export async function radarView(data: RadarData, now: number) {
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
  if (data.xb) { const b = await xbItem(now, data.topRs); if (b) base.push(b); }
  const out: RadarItem[] = [];
  for (const b of base) {
    const price = px[b.sym] ?? null;
    let dist: number | null = null, status: string;
    if (b.strat === 'xs') {
      if (b.stage === 'rtx') {
        if (price != null) dist = (price - b.trigger) / b.atr;
        status = dist != null && dist < 0 ? 'H1 retest tembus low hijau: Market SELL jika H1 tutup di bawahnya' : 'H1 retest aktif: tunggu H1 tutup di bawah low candle hijau';
      } else if (b.stage === 'wait_green') {
        if (price != null) dist = Math.min(0.25, Math.max(0, (price - b.level) / b.atr));
        status = 'Support H4 sudah jebol: tunggu 1 candle H1 hijau lalu jebol low-nya';
      } else {
        if (price != null) dist = (price - b.level) / b.atr;
        status = dist != null && dist < 0 ? 'Sudah di bawah support H4: sinyal jika tutup merah ≥ 1,2 ATR → H1 RTx' : 'Turun ke support H4 lalu tutup merah ≥ 1,2 ATR → H1 RTx';
      }
    } else {
      if (price != null) dist = (b.trigger - price) / b.atr;
      status = dist != null && dist < 0 ? 'BTC sudah di atas pemicu +1,8%: BUY Top-8 RS24 jika H1 tutup di atasnya' : 'BTC naik ke pemicu +1,8% lalu H1 tutup di atasnya (BUY Top-8 RS24)';
    }
    if (dist != null && (dist > NEAR || dist < -1)) continue;
    if (btcDrop != null && btcDrop < XS_BTC_DROP && b.strat === 'xs') status = 'Ditahan: BTC turun lebih dari 3% dalam 24 jam';
    out.push({ ...b, price, dist, status });
  }
  out.sort((a, b) => Math.abs(a.dist ?? 5) - Math.abs(b.dist ?? 5));
  return { bar: data.bar, builtAt: data.builtAt, items: out, btcUp: data.btcUp, btcDrop, building: false };
}
