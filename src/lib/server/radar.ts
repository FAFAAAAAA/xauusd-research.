/**
 * Radar: coins that are CLOSE to a bot signal, read from Binance public market data with the bot's own rules
 * (public/bot/snr_bot.py 2026.12.05.1: snr_signal + a2_filter, bh_btc_trigger). Nothing is traded here.
 * 4 Dec 2026: the bot runs only ALTS + BIGB, so the radar shows only those two.
 *
 *  ALTS SELL: liquid coins (30 d avg >= $20 jt, top 120 by 24 h volume), D1 close < EMA50, EMA100(H4) < EMA400(H4).
 *               Nearest unused H4 support under the price; a signal comes when an H4 candle CLOSES below it with a bearish
 *               body >= 1.5 x ATR14(H4). Near = price within 1 x ATR14(H4) above it. Levels rebuilt once per H4 candle.
 *  BIGB BUY   : BTC trigger, computed live every minute: the next H1 close at or above (close 2 bars back) x 1.022, with BTC D1 close
 *               > EMA50 and H1 close > EMA200 -> BUY BTC, ETH, SOL, BNB, XRP, DOGE.
 */
const FAPI = 'https://fapi.binance.com/fapi/v1';
const SPOT = 'https://data-api.binance.vision/api/v3';
const H4 = 4 * 3_600_000;
const NOT_COINS = new Set(['USDCUSDT', 'BTCDOMUSDT', 'FDUSDUSDT', 'USDPUSDT', 'TUSDUSDT', 'DEFIUSDT', 'BTCUSDT']);
const PV = 5, KEEP = 10, MIN_VOL = 20_000_000, NEAR = 1.0;
const A2_SLK = 1.0, A2_BODY = 1.5, BH_TRIG = 0.022, BH_SLK = 1.8;
export const RADAR_VERSION = 3;

type K = [number, number, number, number, number, number];   // open ms, o, h, l, c, quote volume
export type RadarStrat = 'a2' | 'bh';
/** per coin, fixed until the next H4 close (ALTS) or the next minute (BIGB) */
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
/** ATR14 exactly like the bot (Wilder, first TR from the second candle) */
const atrBot = (k: K[]) => { let a = -1; for (let i = 1; i < k.length; i++) { const pc = k[i - 1][4], tr = Math.max(k[i][2] - k[i][3], Math.abs(k[i][2] - pc), Math.abs(k[i][3] - pc)); a = a < 0 ? tr : a + (tr - a) / 14; } return a; };
const vol30 = (d1: K[]) => d1.slice(-30).reduce((s, r) => s + r[5], 0) / Math.min(30, d1.length);

/** the unused supports after the walk over the H4 candles (same walk as the bot's snr_signal) */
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

export async function buildRadar(now: number, enabled: { a2: boolean; bh: boolean }): Promise<RadarData> {
  DEADLINE = now + 45_000; TRIED = 0; FAILED = 0;
  const bar = Math.floor(now / H4) * H4;
  const info = await get(`${FAPI}/exchangeInfo`).catch(() => null);
  const trading = new Set<string>();
  for (const s of info?.symbols ?? []) if (s.contractType === 'PERPETUAL' && s.quoteAsset === 'USDT' && s.status === 'TRADING') trading.add(s.symbol);
  const ok = (s: string) => !trading.size || trading.has(s);
  const items: RadarBase[] = [];
  // BTC filter of ALTS (24 h drop) and the H4 trend shown on the page
  const btc = await klines('BTCUSDT', '4h', 1000, now).catch(() => [] as K[]);
  const btcDrop = btc.length >= 7 ? btc[btc.length - 1][4] / btc[btc.length - 7][4] - 1 : null;
  const btcRef24 = btc.length >= 6 ? btc[btc.length - 6][4] : null;   // close 6 closed H4 bars back = 24 h reference at the upcoming H4 close
  const btcUp = btc.length >= 210 && btc[btc.length - 1][4] > emaLast(btc.map((r) => r[4]), 200);
  if (enabled.a2) {
    const tick: any[] = await get(`${FAPI}/ticker/24hr`).catch(() => []);
    // most traded first, at most 120 coins (the 30-day average >= $20 jt check below keeps the bot's rule)
    const cand = tick.filter((t) => ok(t.symbol) && t.symbol.endsWith('USDT') && !NOT_COINS.has(t.symbol) && Number(t.quoteVolume) >= 0.25 * MIN_VOL)
      .sort((a, b) => Number(b.quoteVolume) - Number(a.quoteVolume)).slice(0, 120).map((t) => t.symbol as string);
    await pool(cand, 8, async (sym) => {
      const d1 = await klines(sym, '1d', 400, now); if (d1.length < 60 || vol30(d1) < MIN_VOL) return;
      if (!(d1[d1.length - 1][4] < emaLast(d1.map((r) => r[4]), 50))) return;
      const long = await klines(sym, '4h', 1500, now); if (long.length < 401) return;
      const cl = long.map((r) => r[4]);
      if (!(emaLast(cl, 100) < emaLast(cl, 400))) return;                     // ALTS trend: EMA100 < EMA400 (H4)
      const h4 = long.slice(-600), atr = atrBot(h4), close = cl[cl.length - 1]; if (!(atr > 0)) return;
      const below = altSupports(h4).filter((lv) => lv <= close); if (!below.length) return;
      const lv = Math.max(...below);
      if ((close - lv) / atr > 3) return;   // far away even before the live price
      const sl = lv + A2_SLK * atr;          // the bot sets SL = signal close + 1.0 ATR; the close is not known yet, so the line uses the support
      items.push({ sym, strat: 'a2', side: 'SELL', level: lv, trigger: lv, sl, tp: lv - 2 * (sl - lv), atr, note: `support H4, body ≥ ${String(A2_BODY).replace('.', ',')} ATR` });
    });
  }
  if (!btc.length) FAILED += 5;   // without BTC the hold rule is unknown: treat as a bad build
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
      const atr = atrBot(h1);
      if (up && lastR2 < BH_TRIG && atr > 0) {
        const base = c[n - 2], trig = base * (1 + BH_TRIG), sl = trig - BH_SLK * atr;
        item = { sym: 'BTCUSDT', strat: 'bh', side: 'BUY', level: base, trigger: trig, sl, tp: trig + 2 * (trig - sl), atr, note: 'pemicu → BUY 6 koin besar' };
      }
    }
  } catch { item = BH.item; /* keep the last one on a failed call */ }
  BH = { at: now, item };
  return item;
}

let PX: { at: number; px: Record<string, number> } = { at: 0, px: {} };
/** live view: distance of the live price to each signal, near ones only, nearest first */
export async function radarView(data: RadarData, now: number) {
  // live prices: short wait (a slow Binance answer kept the page's radar on a spinner), last good prices for 10 minutes as a fallback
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
  const base = (data.items ?? []).filter((b) => b.strat === 'a2');     // a cache built before 4 Dec 2026 can still hold retired parts
  if (data.bh) { const b = await bhItem(now); if (b) base.push(b); }
  const out: RadarItem[] = [];
  for (const b of base) {
    const price = px[b.sym] ?? null;
    let dist: number | null = null, status: string;
    if (b.strat === 'a2') { if (price != null) dist = (price - b.level) / b.atr; status = dist != null && dist < 0 ? 'Sudah di bawah support: sinyal jika H4 tutup di bawahnya dengan body besar' : 'Turun ke support lalu H4 tutup di bawahnya'; }
    else { if (price != null) dist = (b.trigger - price) / b.atr; status = dist != null && dist < 0 ? 'BTC sudah di atas pemicu: BUY 6 koin besar jika H1 tutup di atasnya' : 'BTC naik ke pemicu lalu H1 tutup di atasnya (BUY 6 koin besar)'; }
    if (dist != null && (dist > NEAR || dist < -1)) continue;
    if (btcDrop != null && btcDrop < -0.04 && b.strat === 'a2') status = 'Ditahan: BTC turun lebih dari 4% dalam 24 jam';
    out.push({ ...b, price, dist, status });
  }
  out.sort((a, b) => Math.abs(a.dist ?? 5) - Math.abs(b.dist ?? 5));
  return { bar: data.bar, builtAt: data.builtAt, items: out, btcUp: data.btcUp, btcDrop, building: false };
}
