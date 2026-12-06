/**
 * Radar: coins that are CLOSE to a bot signal, read from Binance public market data with the bot's own rules
 * (public/bot/snr_bot.py 2026.12.06.2: IFVG + SQZ + BIGB + ALTS). Nothing is traded here.
 *
 *  IFVG SELL : liquid USDT coins (30 d avg >= $20 jt), rolling 24h candles aligned to the next H6 close (00/06/12/18 UTC),
 *              active Bullish FVG (gap >= 0.25 ATR14, age <= 8 bars), price below EMA50. Fires when the next rolling 24h candle
 *              closes below the FVG bottom with bearish body >= 0.8 ATR14.
 *  SQZ SELL  : liquid USDT coins, H4 volatility compression (ATR14/ATR60 < 0.68 on the last 1–2 closed H4 bars). Fires when
 *              the next H4 candle closes below the 20-bar low with bearish body >= 1.2 ATR14.
 *  BIGB BUY  : BTC trigger, computed live every minute: next H1 close >= (close 2 bars back) x 1.022, with BTC D1 > EMA50
 *              and H1 > EMA200 -> BUY major coins in priority order (BTC, ETH, SOL, BNB, XRP, DOGE).
 */
const FAPI = 'https://fapi.binance.com/fapi/v1';
const SPOT = 'https://data-api.binance.vision/api/v3';
const H4 = 4 * 3_600_000, H6 = 6 * 3_600_000;
const NOT_COINS = new Set(['USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT']);
const PV = 5, KEEP = 10, MIN_VOL = 20_000_000, NEAR = 1.0;
const IV_FVG_ATR = 0.25, IV_AGE = 8, IV_BODY = 0.8, IV_SL_PAD = 0.25;
const SQ_RATIO = 0.68, SQ_LL = 20, SQ_BODY = 1.2, SQ_SLK = 1.5;
const A2_SLK = 1.0, A2_BODY = 1.5;
const BH_TRIG = 0.022, BH_SLK = 1.8;
export const RADAR_VERSION = 5;

type K = [number, number, number, number, number, number];   // open ms, o, h, l, c, quote volume
export type RadarStrat = 'iv' | 'sq' | 'a2' | 'bh';
/** per coin, fixed until the next H4 / H6 close (IFVG, SQZ) or the next minute (BIGB) */
export interface RadarBase { sym: string; strat: RadarStrat; side: 'BUY' | 'SELL'; level: number; trigger: number; sl: number; tp: number; atr: number; note: string; at?: number }
export interface RadarItem extends RadarBase { price: number | null; dist: number | null; status: string }
export interface RadarData { v?: number; bar: number; builtAt: number; btcDrop: number | null; btcRef24?: number | null; btcUp: boolean; bh?: boolean; items: RadarBase[]; tried?: number; failed?: number }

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

/** Aggregate closed 6h candles (oldest first) into rolling 24h candles aligned to the end of `h6`. */
export function roll24FromH6(h6: K[]): K[] {
  const n = h6.length;
  if (n < 4) return [];
  const out: K[] = [];
  for (let i = n % 4; i < n; i += 4) {
    let hi = -Infinity, lo = Infinity, qv = 0;
    for (let j = i; j < i + 4; j++) {
      if (h6[j][2] > hi) hi = h6[j][2];
      if (h6[j][3] < lo) lo = h6[j][3];
      qv += h6[j][5];
    }
    out.push([h6[i][0], h6[i][1], hi, lo, h6[i + 3][4], qv]);
  }
  return out;
}

/** Active Bullish FVGs still valid for the UPCOMING rolling-24h bar (same state machine as bot's ifvg_signal). */
export function ifvgCandidate(h6: K[]): { lo: number; hi: number; atr: number; ema50: number; lastClose: number } | null {
  if (h6.length < 284) return null;
  // Drop the last 3 closed 6h bars (which belong to the currently forming 24h bar ending at the next H6 close)
  const d24 = roll24FromH6(h6.slice(0, -3));
  const n = d24.length;
  if (n < 69) return null;
  const atr = wilderSeries(d24, 14);
  const e50 = emaSeries(d24.map((r) => r[4]), 50);
  let fvgs: Array<[number, number, number, number]> = [];
  for (let k = 20; k < n; k++) {
    const ak = atr[k];
    if (ak > 0) {
      if (d24[k][3] > d24[k - 2][2] && d24[k][3] - d24[k - 2][2] >= IV_FVG_ATR * ak) {
        fvgs.push([1, d24[k - 2][2], d24[k][3], k]);
      } else if (d24[k][2] < d24[k - 2][3] && d24[k - 2][3] - d24[k][2] >= IV_FVG_ATR * ak) {
        fvgs.push([-1, d24[k][2], d24[k - 2][3], k]);
      }
    }
    if (fvgs.length) fvgs = fvgs.filter((z) => k - z[3] <= IV_AGE);
    if (!fvgs.length || d24[k][4] <= 0 || k < 52) continue;
    const ck = d24[k][4];
    const rem: Array<[number, number, number, number]> = [];
    for (const z of fvgs) {
      if (k === z[3]) { rem.push(z); continue; }
      if (z[0] === 1 && ck < z[1]) continue;
      if (z[0] === -1 && ck > z[2]) continue;
      rem.push(z);
    }
    fvgs = rem;
  }
  // Keep only Bullish FVGs that will still have age <= IV_AGE (8) on the upcoming bar k = n
  const active = fvgs.filter((z) => z[0] === 1 && n - z[3] <= IV_AGE);
  const lastAtr = atr[n - 1], lastEma = e50[n - 1], lastClose = h6[h6.length - 1][4];
  if (!active.length || !(lastAtr > 0) || !(lastClose > 0)) return null;
  // Pick the active Bullish FVG whose bottom is nearest to current price (highest lo <= price + 1 ATR)
  const best = active.sort((a, b) => Math.abs(lastClose - a[1]) - Math.abs(lastClose - b[1]))[0];
  return { lo: best[1], hi: best[2], atr: lastAtr, ema50: lastEma, lastClose };
}

/** SQZ candidate for the UPCOMING H4 bar (compression already true on bar n-1 or n-2, watching 20-bar low). */
export function sqzCandidate(h4: K[]): { ll20: number; atr: number; lastClose: number } | null {
  const n = h4.length;
  if (n < 150) return null;
  const a14 = wilderSeries(h4, 14), a60 = wilderSeries(h4, 60);
  const sq1 = a60[n - 1] > 0 && a14[n - 1] / a60[n - 1] < SQ_RATIO;
  const sq2 = a60[n - 2] > 0 && a14[n - 2] / a60[n - 2] < SQ_RATIO;
  if (!(sq1 || sq2)) return null;
  let ll20 = Infinity;
  for (let j = n - SQ_LL; j < n; j++) if (h4[j][3] < ll20) ll20 = h4[j][3];
  const atr = a14[n - 1], lastClose = h4[n - 1][4];
  if (!(atr > 0) || !(lastClose > 0) || !Number.isFinite(ll20)) return null;
  return { ll20, atr, lastClose };
}

export const radarBar = (now: number) => Math.max(Math.floor(now / H4) * H4, Math.floor(now / H6) * H6);

/** unused H4 pivot supports (same walk as snr_bot.py snr_signal) */
export function altSupports(h4: K[]): number[] {
  const n = h4.length, sup: Array<[number, boolean]> = [];
  for (let k = 2 * PV; k < n; k++) {
    const q = k - PV; let low = true;
    for (let j = q - PV; j <= q + PV; j++) if (h4[j][3] < h4[q][3]) { low = false; break; }
    if (low) { sup.push([h4[q][3], false]); if (sup.length > KEEP) sup.shift(); }
    const c = h4[k][4], pc = h4[k - 1][4];
    for (const lv of sup) if (!lv[1] && c < lv[0] && pc >= lv[0]) lv[1] = true;
  }
  return sup.filter((x) => !x[1]).map((x) => x[0]);
}

export async function buildRadar(now: number, enabled: { iv: boolean; sq: boolean; a2: boolean; bh: boolean }): Promise<RadarData> {
  DEADLINE = now + 45_000; TRIED = 0; FAILED = 0;
  const bar = radarBar(now);
  const info = await get(`${FAPI}/exchangeInfo`).catch(() => null);
  const trading = new Set<string>();
  for (const s of info?.symbols ?? []) if (s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING') trading.add(s.symbol);
  const ok = (s: string) => !trading.size || trading.has(s);
  const items: RadarBase[] = [];
  const btc = await klines('BTCUSDT', '4h', 260, now).catch(() => [] as K[]);
  const btcDrop = btc.length >= 7 ? btc[btc.length - 1][4] / btc[btc.length - 7][4] - 1 : null;
  const btcRef24 = btc.length >= 6 ? btc[btc.length - 6][4] : null;
  const btcUp = btc.length >= 210 && btc[btc.length - 1][4] > emaLast(btc.map((r) => r[4]), 200);
  if (enabled.iv || enabled.sq || enabled.a2) {
    const tick: any[] = await get(`${FAPI}/ticker/24hr`).catch(() => []);
    const cand = tick.filter((t) => ok(t.symbol) && t.symbol.endsWith('USDT') && !NOT_COINS.has(t.symbol) && Number(t.quoteVolume) >= 0.25 * MIN_VOL)
      .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume)).slice(0, 120).map((t) => t.symbol as string);
    await pool(cand, 8, async (sym) => {
      const d1 = await klines(sym, '1d', enabled.a2 ? 400 : 32, now);
      if (d1.length < 20 || vol30(d1) < MIN_VOL) return;
      const d1Down = d1.length >= 60 && d1[d1.length - 1][4] < emaLast(d1.map((r) => r[4]), 50);
      if (enabled.iv) {
        const h6 = await klines(sym, '6h', 400, now);
        const c = ifvgCandidate(h6);
        if (c && c.lastClose < c.ema50 * 1.04) {
          const dist = (c.lastClose - c.lo) / c.atr;
          if (dist <= 2.5 && dist >= -1.5) {
            const sd = Math.max(c.hi - c.lo + IV_SL_PAD * c.atr, 1.0 * c.atr);
            const sl = c.lo + sd;
            items.push({ sym, strat: 'iv', side: 'SELL', level: c.lo, trigger: c.lo, sl, tp: c.lo - 2 * sd, atr: c.atr, note: `FVG 24j jebol, body ≥ ${String(IV_BODY).replace('.', ',')} ATR` });
          }
        }
      }
      const needA2 = enabled.a2 && sym !== 'BTCUSDT' && d1Down;
      if (enabled.sq || needA2) {
        const long = await klines(sym, '4h', needA2 ? 1500 : 240, now);
        if (enabled.sq) {
          const c = sqzCandidate(long.slice(-240));
          if (c) {
            const dist = (c.lastClose - c.ll20) / c.atr;
            if (dist <= 2.5 && dist >= -1.5) {
              const sd = SQ_SLK * c.atr;
              const sl = c.ll20 + sd;
              items.push({ sym, strat: 'sq', side: 'SELL', level: c.ll20, trigger: c.ll20, sl, tp: c.ll20 - 2 * sd, atr: c.atr, note: `squeeze H4, low 20 + body ≥ ${String(SQ_BODY).replace('.', ',')} ATR` });
            }
          }
        }
        if (needA2 && long.length >= 401) {
          const cl = long.map((r) => r[4]);
          if (emaLast(cl, 100) < emaLast(cl, 400)) {
            const h4 = long.slice(-600), atr = wilderSeries(h4, 14)[h4.length - 1], close = cl[cl.length - 1];
            if (atr > 0) {
              const below = altSupports(h4).filter((lv) => lv <= close);
              if (below.length) {
                const lv = Math.max(...below);
                if ((close - lv) / atr <= 3) {
                  const sl = lv + A2_SLK * atr;
                  items.push({ sym, strat: 'a2', side: 'SELL', level: lv, trigger: lv, sl, tp: lv - 2 * (sl - lv), atr, note: `support H4, body ≥ ${String(A2_BODY).replace('.', ',')} ATR` });
                }
              }
            }
          }
        }
      }
    });
  }
  if (!btc.length && enabled.a2) FAILED += 5;
  return { v: RADAR_VERSION, bar, builtAt: Date.now(), btcDrop, btcRef24, btcUp, bh: enabled.bh, items, tried: TRIED, failed: FAILED };
}

/** BIGB trigger for the next H1 close (live, kept 60 s): null when BTC's trend filters are off or it would not be a first cross */
let BH: { at: number; item: RadarBase | null } = { at: 0, item: null };
async function bhItem(now: number): Promise<RadarBase | null> {
  if (BH.at && now - BH.at < 60_000) return BH.item;
  let item: RadarBase | null = null;
  try {
    const [h1, d1] = await Promise.all([klines('BTCUSDT', '1h', 1000, now), klines('BTCUSDT', '1d', 400, now)]);
    const n = h1.length, c = h1.map((r) => r[4]);
    if (n >= 210 && d1.length >= 51) {
      const lastR2 = c[n - 1] / c[n - 3] - 1;
      const up = d1[d1.length - 1][4] > emaLast(d1.map((r) => r[4]), 50) && c[n - 1] > emaLast(c, 200);
      const atr = wilderSeries(h1, 14)[n - 1];
      if (up && lastR2 < BH_TRIG && atr > 0) {
        const base = c[n - 2], trig = base * (1 + BH_TRIG), sl = trig - BH_SLK * atr;
        item = { sym: 'BTCUSDT', strat: 'bh', side: 'BUY', level: base, trigger: trig, sl, tp: trig + 2 * (trig - sl), atr, note: 'pemicu → BUY koin besar' };
      }
    }
  } catch { item = BH.item; /* keep the last one on a failed call */ }
  BH = { at: now, item };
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
  const base = (data.items ?? []).filter((b) => b.strat === 'iv' || b.strat === 'sq' || b.strat === 'a2');
  if (data.bh) { const b = await bhItem(now); if (b) base.push(b); }
  const out: RadarItem[] = [];
  for (const b of base) {
    const price = px[b.sym] ?? null;
    let dist: number | null = null, status: string;
    if (b.strat === 'iv') {
      if (price != null) dist = (price - b.level) / b.atr;
      status = dist != null && dist < 0 ? 'Sudah di bawah FVG: sinyal jika H6 tutup merah ≥ 0,8 ATR' : 'Turun ke batas bawah FVG lalu tutup di bawahnya';
    } else if (b.strat === 'sq') {
      if (price != null) dist = (price - b.level) / b.atr;
      status = dist != null && dist < 0 ? 'Sudah di bawah low 20: sinyal jika H4 tutup merah ≥ 1,2 ATR' : 'Kompresi aktif — turun menembus low 20 lalu H4 tutup merah';
    } else if (b.strat === 'a2') {
      if (price != null) dist = (price - b.level) / b.atr;
      status = dist != null && dist < 0 ? 'Sudah di bawah support: sinyal jika H4 tutup di bawahnya dengan body besar' : 'Turun ke support lalu H4 tutup di bawahnya';
    } else {
      if (price != null) dist = (b.trigger - price) / b.atr;
      status = dist != null && dist < 0 ? 'BTC sudah di atas pemicu: BUY koin besar jika H1 tutup di atasnya' : 'BTC naik ke pemicu lalu H1 tutup di atasnya (BUY koin besar)';
    }
    if (dist != null && (dist > NEAR || dist < -1)) continue;
    if (btcDrop != null && btcDrop < -0.04 && b.strat === 'a2') status = 'Ditahan: BTC turun lebih dari 4% dalam 24 jam';
    out.push({ ...b, price, dist, status });
  }
  out.sort((a, b) => Math.abs(a.dist ?? 5) - Math.abs(b.dist ?? 5));
  return { bar: data.bar, builtAt: data.builtAt, items: out, btcUp: data.btcUp, btcDrop, building: false };
}
