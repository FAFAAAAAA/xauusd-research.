import type { Candle } from '../types';
import { TIMEFRAME_MS } from '../types';
import type { StrategyAdapter, StrategyContext, StrategyEventDraft } from './adapter';
import { emaLast } from './breakout';
import { altLiquid } from './alt2';

/**
 * ALTS + BIGB, the two parts of the Binance bot since 4-5 Dec 2026 (public/bot/snr_bot.py 2026.12.05.2: snr_signal + a2_filter,
 * bh_btc_trigger + bh_coin_sl). Same rules, closed candles only, UTC. BTC comes in as the reference instrument (ctx.ref).
 * Backtest research (scalping_lab/alt_sell_lab): 155 coins Jan 2021 - Oct 2026, fee + slippage + funding, portfolio PF 1.45.
 * The website engine replays one coin at a time (no portfolio caps), so results here are per coin.
 */
const H1 = 3_600_000, H4 = 4 * H1, H6 = 6 * H1, DAY = 86_400_000;
const PV = 5, KEEP = 10, WIN = 600;
const A2_BODY = 1.5, A2_SLK = 1.0, A2_SL_MIN = 0.01, A2_SL_MAX = 0.15, A2_HOURS = 504, BTC_DROP = 0.04;
const BH_TRIG = 0.022, BH_SLK = 1.8, BH_SL_MIN = 0.005, BH_SL_MAX = 0.1, BH_HOURS = 12;
const IV_FVG_ATR = 0.25, IV_AGE = 8, IV_BODY = 0.8, IV_SL_PAD = 0.25, IV_SL_MIN = 0.01, IV_SL_MAX = 0.12, IV_HOURS = 240;
const SQ_RATIO = 0.68, SQ_LL = 20, SQ_BODY = 1.2, SQ_SLK = 1.5, SQ_SL_MIN = 0.01, SQ_SL_MAX = 0.12, SQ_HOURS = 96;

/** Wilder ATR series, first TR = high - low (same as the bot's wilder()) */
function wilderSeries(k: readonly Candle[], n: number): number[] {
  const out: number[] = [];
  let a = -1;
  for (let i = 0; i < k.length; i++) {
    const pc = i ? k[i - 1].close : k[0].close;
    const tr = Math.max(k[i].high - k[i].low, Math.abs(k[i].high - pc), Math.abs(k[i].low - pc));
    a = a < 0 ? tr : a + (tr - a) / n;
    out.push(a);
  }
  return out;
}
function wilderLast(k: readonly Candle[], n: number): number {
  const s = wilderSeries(k, n);
  return s.length ? s[s.length - 1] : -1;
}
function emaSeries(v: readonly number[], n: number): number[] {
  const a = 2 / (n + 1), out = [v[0]];
  for (let i = 1; i < v.length; i++) out.push(a * v[i] + (1 - a) * out[i - 1]);
  return out;
}
const isBtc = (s: string) => /^BTCUSDT?$/i.test(s);
const barsOf = (ctx: StrategyContext, hours: number) => Math.max(1, Math.round((hours * H1) / TIMEFRAME_MS[ctx.timeframe]));

interface StA { lastH4?: number }
export const ALTS_KEY = 'metode_alts';
export const altsAdapter: StrategyAdapter = {
  key: ALTS_KEY,
  name: 'ALTS',
  configured: true,
  testOnly: false,
  warmupCandles: 30,
  requiredTimeframes: ['H4', 'D1'],
  htfWindow: { H4: 1500, D1: 400 },
  ref: { symbol: 'BTCUSD', timeframes: ['H4'], window: { H4: 10 } },
  evaluate(ctx) {
    const bar = ctx.candles[ctx.candles.length - 1];
    const long = ctx.htf?.H4, d1 = ctx.htf?.D1;
    if (!bar || !long || long.length < 401 || !d1 || d1.length < 60 || isBtc(ctx.symbol)) return [];
    const last = long[long.length - 1];
    if (last.time + H4 !== ctx.now) return [];
    const st = ctx.state as StA;
    if (st.lastH4 === last.time) return [];
    st.lastH4 = last.time;
    // coin falling: last D1 close < EMA50(D1); liquid yesterday (30-day avg >= $20 jt/day); params.altAll = true ignores liquidity
    const dc = d1.map((x) => x.close);
    if (!(dc[dc.length - 1] < emaLast(dc, 50))) return [];
    if (ctx.params.altAll !== true && !altLiquid(String(ctx.symbol ?? ''), Math.floor(ctx.now / DAY) - 1)) return [];
    // support break on the last 600 H4 candles (same walk as the bot's snr_signal)
    const h4 = long.slice(-WIN), n = h4.length;
    const sup: Array<{ p: number; used: boolean }> = [];
    let hit: number | null = null;
    for (let k = 2 * PV; k < n; k++) {
      const q = k - PV; let isLow = true;
      for (let j = q - PV; j <= q + PV; j++) if (h4[j].low < h4[q].low) { isLow = false; break; }
      if (isLow) { sup.push({ p: h4[q].low, used: false }); if (sup.length > KEEP) sup.shift(); }
      const c = h4[k].close, pc = h4[k - 1].close;
      for (const lv of sup) if (!lv.used && c < lv.p && pc >= lv.p) { lv.used = true; if (k === n - 1 && hit === null) hit = lv.p; }
    }
    if (hit === null) return [];
    // BTC did not fall more than 4% in the 24 h before this H4 close (BTC H4 close vs 6 candles before)
    const b = ctx.ref?.H4;
    if (!b || b.length < 7 || b[b.length - 1].time !== last.time) return [];
    const drop = b[b.length - 1].close / b[b.length - 7].close - 1;
    if (drop < -BTC_DROP) return [];
    // strong bearish body and H4 downtrend, SL = close + 1.0 x ATR14(H4) within 1%..15%
    const a4 = wilderLast(long, 14), c = last.close, body = last.open - c;
    if (!(a4 > 0 && c > 0 && body >= A2_BODY * a4)) return [];
    const cl = long.map((x) => x.close);
    if (!(emaLast(cl, 100) < emaLast(cl, 400))) return [];
    const sl = c + A2_SLK * a4, d = (sl - c) / c;
    if (!(d >= A2_SL_MIN && d <= A2_SL_MAX)) return [];
    const out: StrategyEventDraft[] = [{
      type: 'SETUP_CONFIRMED', candleTime: bar.time, price: bar.close, zone: null,
      confirmations: { trend: 'Turun (D1 < EMA50, EMA100 H4 < EMA400)' },
      status: `SELL ALTS: close H4 menembus support ${hit} dengan body ${(body / a4).toFixed(1)} × ATR`,
      details: { side: 'short', stop_loss: sl, slot: `alts:-1@${bar.time}`, component: 'alts', level: hit, body_atr: Number((body / a4).toFixed(2)), max_bars: barsOf(ctx, A2_HOURS) },
    }];
    return out;
  },
};

interface StB { lastH1?: number }
export const BIGB_KEY = 'metode_bigb';
export const bigbAdapter: StrategyAdapter = {
  key: BIGB_KEY,
  name: 'BIGB',
  configured: true,
  testOnly: false,
  warmupCandles: 30,
  requiredTimeframes: ['H1'],
  htfWindow: { H1: 500 },
  ref: { symbol: 'BTCUSD', timeframes: ['H1', 'D1'], window: { H1: 1000, D1: 400 } },
  evaluate(ctx) {
    const bar = ctx.candles[ctx.candles.length - 1];
    const h1 = ctx.htf?.H1;
    if (!bar || !h1 || h1.length < 30) return [];
    const last = h1[h1.length - 1];
    if (last.time + H1 !== ctx.now) return [];
    const st = ctx.state as StB;
    if (st.lastH1 === last.time) return [];
    st.lastH1 = last.time;
    // BTC trigger: H1 close / close 2 bars back - 1 >= 2.2% (first cross), BTC D1 close > EMA50, BTC H1 close > EMA200
    const bh = ctx.ref?.H1, bd = ctx.ref?.D1;
    if (!bh || bh.length < 210 || !bd || bd.length < 51 || bh[bh.length - 1].time !== last.time) return [];
    const c = bh.map((x) => x.close), m = c.length;
    const r2 = c[m - 1] / c[m - 3] - 1, r2p = c[m - 2] / c[m - 4] - 1;
    if (!(r2 >= BH_TRIG && r2p < BH_TRIG)) return [];
    const dc = bd.map((x) => x.close);
    if (!(dc[dc.length - 1] > emaLast(dc, 50) && c[m - 1] > emaLast(c, 200))) return [];
    // this coin: SL = H1 close - 1.8 x ATR14(H1) within 0.5%..10%
    const a1 = wilderLast(h1, 14), close = last.close, sl = close - BH_SLK * a1, d = (close - sl) / close;
    if (!(a1 > 0 && d >= BH_SL_MIN && d <= BH_SL_MAX)) return [];
    const out: StrategyEventDraft[] = [{
      type: 'SETUP_CONFIRMED', candleTime: bar.time, price: bar.close, zone: null,
      confirmations: { trend: 'Naik (BTC D1 > EMA50, BTC H1 > EMA200)' },
      status: `BUY BIGB: BTC naik ${(r2 * 100).toFixed(2)}% dalam 2 jam`,
      details: { side: 'long', stop_loss: sl, slot: `bigb:1@${bar.time}`, component: 'bigb', btc_2h: Number((r2 * 100).toFixed(2)), max_bars: barsOf(ctx, BH_HOURS) },
    }];
    return out;
  },
};

interface StI { lastH6?: number }
export const IFVG_KEY = 'metode_ifvg';
export const ifvgAdapter: StrategyAdapter = {
  key: IFVG_KEY,
  name: 'IFVG',
  configured: true,
  testOnly: false,
  warmupCandles: 30,
  requiredTimeframes: ['H1'],
  htfWindow: { H1: 2400 },
  evaluate(ctx) {
    const bar = ctx.candles[ctx.candles.length - 1];
    const h1 = ctx.htf?.H1;
    if (!bar || !h1 || h1.length < 1680 || ctx.now % H6 !== 0) return [];
    const last = h1[h1.length - 1];
    if (last.time + H1 !== ctx.now) return [];
    const st = ctx.state as StI;
    if (st.lastH6 === ctx.now) return [];
    st.lastH6 = ctx.now;
    if (ctx.params.altAll !== true && !altLiquid(String(ctx.symbol ?? ''), Math.floor(ctx.now / DAY) - 1)) return [];
    const buckets = new Map<number, Candle>();
    for (const c of h1) {
      const k = Math.floor((ctx.now - c.time - 1) / DAY);
      const b = buckets.get(k);
      if (!b) buckets.set(k, { time: c.time, open: c.open, high: c.high, low: c.low, close: c.close });
      else { b.high = Math.max(b.high, c.high); b.low = Math.min(b.low, c.low); b.close = c.close; }
    }
    const d24 = [...buckets.entries()].sort((a, b) => b[0] - a[0]).map((x) => x[1]);
    const n = d24.length;
    if (n < 70) return [];
    const atr = wilderSeries(d24, 14);
    const e50 = emaSeries(d24.map((r) => r.close), 50);
    let fvgs: Array<[number, number, number, number]> = [];
    let hit: { sl: number; lo: number; sc: number } | null = null;
    for (let k = 20; k < n; k++) {
      const ak = atr[k];
      if (ak > 0) {
        if (d24[k].low > d24[k - 2].high && d24[k].low - d24[k - 2].high >= IV_FVG_ATR * ak) fvgs.push([1, d24[k - 2].high, d24[k].low, k]);
        else if (d24[k].high < d24[k - 2].low && d24[k - 2].low - d24[k].high >= IV_FVG_ATR * ak) fvgs.push([-1, d24[k].high, d24[k - 2].low, k]);
      }
      if (fvgs.length) fvgs = fvgs.filter((z) => k - z[3] <= IV_AGE);
      if (!fvgs.length || d24[k].close <= 0 || k < 52) continue;
      const ck = d24[k].close, ok = d24[k].open;
      const rem: Array<[number, number, number, number]> = [];
      let fired = false;
      for (const z of fvgs) {
        if (k === z[3]) { rem.push(z); continue; }
        if (z[0] === 1 && ck < z[1]) {
          if (!fired) {
            fired = true;
            if (k === n - 1 && ak > 0 && ck < e50[k] && ok - ck >= IV_BODY * ak) {
              const sd = Math.max(z[2] - ck + IV_SL_PAD * ak, 1.0 * ak);
              if (sd / ck >= IV_SL_MIN && sd / ck <= IV_SL_MAX) hit = { sl: ck + sd, lo: z[1], sc: (ok - ck) / ak };
            }
          }
        } else if (z[0] === -1 && ck > z[2]) { /* inverted bear FVG */ }
        else rem.push(z);
      }
      fvgs = rem;
    }
    if (!hit) return [];
    return [{
      type: 'SETUP_CONFIRMED', candleTime: bar.time, price: bar.close, zone: null,
      confirmations: { trend: 'Turun (24j < EMA50)' },
      status: `SELL IFVG: FVG 24j ${hit.lo} jebol dengan body ${hit.sc.toFixed(1)} × ATR`,
      details: { side: 'short', stop_loss: hit.sl, slot: `ifvg:-1@${bar.time}`, component: 'ifvg', level: hit.lo, body_atr: Number(hit.sc.toFixed(2)), max_bars: barsOf(ctx, IV_HOURS) },
    }];
  },
};

interface StQ { lastH4?: number }
export const SQZ_KEY = 'metode_sqz';
export const sqzAdapter: StrategyAdapter = {
  key: SQZ_KEY,
  name: 'SQZ',
  configured: true,
  testOnly: false,
  warmupCandles: 30,
  requiredTimeframes: ['H4'],
  htfWindow: { H4: 240 },
  evaluate(ctx) {
    const bar = ctx.candles[ctx.candles.length - 1];
    const h4 = ctx.htf?.H4;
    if (!bar || !h4 || h4.length < 150) return [];
    const last = h4[h4.length - 1];
    if (last.time + H4 !== ctx.now) return [];
    const st = ctx.state as StQ;
    if (st.lastH4 === last.time) return [];
    st.lastH4 = last.time;
    if (ctx.params.altAll !== true && !altLiquid(String(ctx.symbol ?? ''), Math.floor(ctx.now / DAY) - 1)) return [];
    const a14 = wilderSeries(h4, 14), a60 = wilderSeries(h4, 60);
    const k = h4.length - 1, ak = a14[k], ok = last.open, ck = last.close;
    if (!(ak > 0 && ck > 0)) return [];
    const sq1 = a60[k - 1] > 0 && a14[k - 1] / a60[k - 1] < SQ_RATIO;
    const sq2 = a60[k - 2] > 0 && a14[k - 2] / a60[k - 2] < SQ_RATIO;
    if (!(sq1 || sq2)) return [];
    let ll20 = Infinity;
    for (let j = k - SQ_LL; j < k; j++) if (h4[j].low < ll20) ll20 = h4[j].low;
    if (!(ck < ll20 && ok - ck >= SQ_BODY * ak)) return [];
    const sd = SQ_SLK * ak;
    if (!(sd / ck >= SQ_SL_MIN && sd / ck <= SQ_SL_MAX)) return [];
    return [{
      type: 'SETUP_CONFIRMED', candleTime: bar.time, price: bar.close, zone: null,
      confirmations: { trend: 'Kompresi H4 (ATR14/ATR60 < 0,68)' },
      status: `SELL SQZ: kompresi H4 jebol low 20 (${ll20}) body ${((ok - ck) / ak).toFixed(1)} × ATR`,
      details: { side: 'short', stop_loss: ck + sd, slot: `sqz:-1@${bar.time}`, component: 'sqz', level: ll20, body_atr: Number(((ok - ck) / ak).toFixed(2)), max_bars: barsOf(ctx, SQ_HOURS) },
    }];
  },
};
