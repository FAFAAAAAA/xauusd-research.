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
const H1 = 3_600_000, H4 = 4 * H1, DAY = 86_400_000;
const PV = 5, KEEP = 10, WIN = 600;
const A2_BODY = 1.5, A2_SLK = 1.0, A2_SL_MIN = 0.01, A2_SL_MAX = 0.15, A2_HOURS = 504, BTC_DROP = 0.04;
const BH_TRIG = 0.022, BH_SLK = 1.8, BH_SL_MIN = 0.005, BH_SL_MAX = 0.1, BH_HOURS = 12;

/** Wilder ATR at the last candle, first TR = high - low (same as the bot's wilder()) */
function wilderLast(k: readonly Candle[], n: number): number {
  let a = -1;
  for (let i = 0; i < k.length; i++) {
    const pc = i ? k[i - 1].close : k[0].close;
    const tr = Math.max(k[i].high - k[i].low, Math.abs(k[i].high - pc), Math.abs(k[i].low - pc));
    a = a < 0 ? tr : a + (tr - a) / n;
  }
  return a;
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
