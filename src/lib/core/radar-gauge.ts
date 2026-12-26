/** Entry gates of the live pair (bot 2026.12.26.1). One copy for the server radar, the live list, the coin sheet, Info radar and the
 *  Bitcoin chart, so no two places can disagree about "ditahan" and "lolos". */
export const PAIR = {
  btc24: -0.05, top: 1.15, calm: 0.045, big: 2.5, bigShow: 2.2,                                 // P12S SELL (bigShow: the radar leaves out coins further below `big`)
  body2h: 0.9, br2h: 0.45, slk: 1.2, slMin: 0.015, slMax: 0.05 * 1.2 / 1.4, gapH: 2,                         // the last 2 hours as one candle, stop in ATR14(H4) and its limits, hours between two SELL entries
  hot: 0.07, wild: 0.08, short: 0.6, near20: -0.02, vol: 2, taker: 0.53, body1: 0.45,                        // SQZ-A BUY
  cdH: { xs: 4, xb: 4 } as Record<string, number>,
} as const;

/** the market as both parts see it; null = not readable, and the bot then skips the signal */
export interface PairMarket {
  btcDrop: number | null; btcDistEma50: number | null; btcDistEma20: number | null;
  topOn: boolean; top: number | null;
  /** 72 h returns of all liquid coins: median, and the distance between the 75th and 25th percentile */
  median: number | null; spread: number | null;
}
const num = (x: number, dp: number) => Math.abs(x).toFixed(dp).replace('.', ',');
/** two decimals, never rounded up: 2,499 must not read as 2,50 next to "perlu ≥ 2,5" */
export const ratioId = (x: number) => num(Math.floor(x * 100 + 1e-6) / 100, 2);
export const pctId = (x: number, dp = 2) => `${x > 0 ? '+' : x < 0 ? '−' : ''}${num(x * 100, dp)}%`;
/** stop distance and its limits (1,5% to 4,28%): rounded so that a stop outside the limits never reads as one inside, and the other way round */
export const slId = (sd: number) => `${num((sd > PAIR.slMax ? Math.ceil(sd * 1e4 - 1e-6) : Math.floor(sd * 1e4 + 1e-6)) / 100, 2)}%`;
export const SL_NEED = 'perlu 1,5% sampai 4,28%';

/** what the server sends per P12S coin for the next 15-minute check */
export interface XsWindow {
  /** the 2 hours that end there, 7 of their 8 candles closed: open, high, low */
  w2?: { o: number; hi: number; lo: number } | null;
  /** the 4-hour candle that ends there: ATR14 and close of the one before it, high and low of its 15 closed quarters */
  h4?: { a: number; pc: number; hi: number; lo: number } | null;
}

/** P12S as the bot will compute it if the 15-minute candle closes at `price`: the fall of the last 2 hours in ATR14(H4) and as a share of their range, and the stop distance.
 *  `bar` = high and low of the forming 15-minute candle, when known. */
export function xsLive(it: XsWindow, price: number | null, bar?: { hi: number; lo: number } | null): { bodyAtr: number | null; br2h: number | null; sd: number | null } {
  const w = it.w2, h = it.h4;
  if (!w || !h || price == null || !(price > 0)) return { bodyAtr: null, br2h: null, sd: null };
  const hi = Math.max(price, bar?.hi ?? price), lo = Math.min(price, bar?.lo ?? price);
  const H = Math.max(h.hi, hi), L = Math.min(h.lo, lo), atr = h.a + (Math.max(H - L, Math.abs(H - h.pc), Math.abs(L - h.pc)) - h.a) / 14;
  const top = Math.max(w.hi, hi), low = Math.min(w.lo, lo);
  return { bodyAtr: atr > 0 ? (w.o - price) / atr : null, br2h: top > low ? (w.o - price) / (top - low) : null, sd: atr > 0 ? (PAIR.slk * atr) / price : null };
}

/** start of the 15 minutes `t` lies in (ms) */
export const quarter = (t: number) => Math.floor(t / 900_000) * 900_000;
/** time left until a pause that started with the entry or signal at `from` no longer blocks the next 15-minute check (0 = it does not) */
export function pauseLeft(from: number, hours: number, now: number): number {
  const until = quarter(from) + hours * 3_600_000;
  return until > quarter(now) + 900_000 ? until - now : 0;
}

/** why P12S would not SELL now (undefined = nothing in the way). `big` = long/short ratio of the coin's top-trader accounts, `sd` = stop distance: null = not readable, left out = market question only */
export function xsHeld(m: PairMarket, fundOk?: boolean, big?: number | null, sd?: number | null): string | undefined {
  if (m.btcDrop == null) return 'Ditahan: BTC 24 jam belum terbaca';
  if (m.btcDrop < PAIR.btc24) return `Ditahan: BTC ${pctId(m.btcDrop)} dalam 24 jam (batas −5%)`;
  if (m.btcDistEma50 == null) return 'Ditahan: EMA50 BTC belum terbaca';
  if (m.btcDistEma50 >= 0) return `Ditahan: BTC di atas EMA50 (${pctId(m.btcDistEma50)})`;
  if (m.spread == null) return 'Ditahan: keadaan pasar 72 jam belum terbaca';
  if (m.spread < PAIR.calm) return `Ditahan: pasar terlalu tenang (jarak antar koin ${num(m.spread * 100, 1)}%, perlu ≥ 4,5%)`;
  if (m.topOn && m.top == null) return 'Ditahan: L/S top trader BTC belum terbaca';
  if (m.topOn && m.top != null && m.top < PAIR.top) return `Ditahan: L/S top trader BTC ${num(m.top, 2)} di bawah 1,15`;
  if (big === null) return 'Ditahan: rasio trader besar koin ini belum terbaca';
  if (big !== undefined && big < PAIR.big) return `Ditahan: rasio trader besar koin ini ${ratioId(big)} (perlu ≥ 2,5)`;
  if (fundOk === false) return 'Ditahan: funding negatif (P12S butuh settled & berjalan ≥ 0)';
  if (sd === null) return 'Ditahan: jarak SL belum terbaca';
  if (sd !== undefined && (sd < PAIR.slMin || sd > PAIR.slMax)) return `Ditahan: jarak SL ${slId(sd)} (${SL_NEED})`;
  return undefined;
}

/** SQZ-A: how far the entry would be from the 20-day high (entry = at or above the 6 h high) and whether that, or a short crowd, is enough */
export function sqzRoom(it: { level: number; hh20?: number | null; ls?: number | null }, price: number | null): { d20: number | null; ok: boolean } {
  const d20 = it.hh20 ? Math.max(price ?? 0, it.level) / it.hh20 - 1 : null;
  return { d20, ok: (d20 != null && d20 > PAIR.near20) || (it.ls != null && it.ls <= PAIR.short) };
}

/** why SQZ-A would not BUY now (undefined = nothing in the way) */
export function xbHeld(m: PairMarket, it: { level: number; hh20?: number | null; ls?: number | null }, price: number | null, fundOk?: boolean): string | undefined {
  if (m.btcDistEma20 == null) return 'Ditahan: EMA20 BTC belum terbaca';
  if (m.btcDistEma20 <= 0) return `Ditahan: BTC di bawah EMA20 (${pctId(m.btcDistEma20)})`;
  if (m.median == null) return 'Ditahan: keadaan pasar 72 jam belum terbaca';
  if (m.median >= PAIR.hot) return `Ditahan: pasar sudah naik terlalu tinggi (median 72 jam ${pctId(m.median, 1)}, batas +7%)`;
  if (m.spread == null) return 'Ditahan: keadaan pasar 72 jam belum terbaca';
  if (m.spread >= PAIR.wild) return `Ditahan: pasar terlalu liar (jarak antar koin ${num(m.spread * 100, 1)}%, perlu < 8%)`;
  if (fundOk === false) return 'Ditahan: funding positif (SQZ-A butuh settled & berjalan ≤ 0)';
  const r = sqzRoom(it, price);
  if (!r.ok) return r.d20 == null ? 'Ditahan: riwayat 20 hari belum cukup' : `Ditahan: ${num(r.d20 * 100, 1)}% di bawah puncak 20 hari dan rasio akun ${it.ls == null ? 'belum terbaca' : num(it.ls, 2)} (perlu ≤ 2% atau rasio ≤ 0,6)`;
  return undefined;
}

export type RadarGaugeTone = 'far' | 'near' | 'lime' | 'go';

export interface RadarGaugeInput {
  strat: 'xs' | 'xb' | 'l8' | 'ob';
  stage?: 'near' | 'sqz' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready' | 'ob_limit' | 'ob_held';
  dist: number | null;
  /** dual funding gate passed (xs: both >= 0, xb: both <= 0); false holds the gauge at red/far */
  fundOk?: boolean;
  /** regime / shield / cooldown hold message; holds gauge at red/far */
  held?: string;
  /** P12S: red body of the last 2 hours in ATR14(H4) units (need >= 0.9) and as a share of their range (need >= 0.45) */
  bodyAtr?: number | null;
  br2h?: number | null;
  /** OB only: zone edges and the SL distance (dist is in SL units) */
  zt?: number;
  zb?: number;
  atr?: number;
}

/** OB: listed (yellow 50%) once the live price is within this many SL distances of the OB candle (SL = 1.0 ATR H1) */
export const OB_NEAR = 0.5;

export interface RadarGaugeState {
  fill: number;
  tone: RadarGaugeTone;
  label: string;
}

/**
 * Progress bar for Radar items (bot 2026.12.26.1: P12S Direct SELL + SQZ-A Direct BUY):
 * - P12S (xs): Direct Market SELL at a 15-minute close, when the last 2 hours fell >= 0.9 ATR14(H4) and close below the low of the 24 hours before them (no retest).
 *   Stays red ('far') if a gate holds it; yellow ('near') while approaching the 24-hour low or while the fall is still too small;
 *   green ('go') once the live price is below that low and the fall is large enough (waiting for the 15-minute close).
 * - SQZ-A (xb): Direct Market BUY at a 15-minute close, when the last 60 minutes close above the high of the 6 hours before
 *   with a green body >= 45%, volume >= 2x, taker buys >= 53%, funding <= 0.
 *   Stays red ('far') if a gate holds it or it is far from the 6h high; yellow ('near') within 0.5 ATR of it;
 *   green ('go') once the live price breaks above it (waiting for the 15-minute close).
 */
export function radarGauge(it: RadarGaugeInput): RadarGaugeState {
  const d = it.dist;
  if (it.strat === 'ob') {   // owner 12 Dec 2026: only two steps · yellow 50% very close to the OB candle · green 100% inside it
    if (d != null && d <= 0) return { fill: 1, tone: 'go', label: 'Harga sudah masuk zona OB' };
    return { fill: 0.5, tone: 'near', label: 'Harga sangat dekat zona OB' };
  }
  if (it.strat === 'l8') {
    if (it.stage !== 'l8_ready') return { fill: 0.25, tone: 'far', label: 'Kandidat L8, pemicu BTC belum lengkap' };
    if (d != null && d <= 0) return { fill: 1, tone: 'go', label: 'Di atas high 4 jam, tunggu candle M5 tutup' };
    return { fill: d != null && d <= 0.33 ? 0.75 : 0.5, tone: 'near', label: 'Pemicu L8 siap, menuju high 4 jam' };
  }
  if (it.strat === 'xs') {
    // Legacy stage fallback in case a cached pre-v11 item is rendered before refresh
    if (it.stage === 'rtx') {
      if (d != null && d <= 0) return { fill: 1, tone: 'go', label: 'Di bawah low hijau, tunggu H1 tutup lalu SELL' };
      return { fill: 0.75, tone: 'lime', label: 'H1 hijau sudah terbentuk, tunggu H1 tutup di bawah low hijau' };
    }
    if (it.stage === 'wait_green') {
      return { fill: 0.5, tone: 'near', label: 'Low sudah jebol kuat, tunggu 1 candle H1 hijau' };
    }
    if (it.held) {
      return { fill: 0.25, tone: 'far', label: it.held };
    }
    if (it.fundOk === false) {
      return { fill: 0.25, tone: 'far', label: 'Ditahan: funding belum ≥ 0 (dual funding fail-closed)' };
    }
    if (d != null && d < 0) {      // exactly on the low is not under it, as in the bot
      const { bodyAtr, br2h } = it;
      if (bodyAtr == null || br2h == null) return { fill: 0.58, tone: 'near', label: 'Tembus low 24 jam, turun 2 jam terakhir belum terbaca' };      // not readable: never green
      if (bodyAtr < PAIR.body2h || br2h < PAIR.br2h) {
        return {
          fill: Math.round((0.58 + 0.32 * Math.min(1, Math.max(0, bodyAtr / PAIR.body2h))) * 100) / 100,
          tone: 'near',
          label: bodyAtr >= PAIR.body2h ? `Tembus low 24 jam, tapi 2 jam terakhir banyak memantul (body ${Math.floor(br2h * 100)}%, perlu ≥ 45%)`
            : `Tembus low 24 jam, turun 2 jam baru ${ratioId(Math.max(0, bodyAtr))} ATR (perlu ≥ 0,9)`,
        };
      }
      return { fill: 1, tone: 'go', label: 'Tembus low 24 jam dan turun cukup kuat, siap SELL saat candle 15 menit tutup' };
    }
    if (d != null && d <= 0.35) {
      return { fill: 0.55, tone: 'near', label: 'Sangat dekat low 24 jam, belum tembus' };
    }
    return { fill: 0.25, tone: 'far', label: 'Menuju low 24 jam' };
  }
  // xb = SQZ-A Direct BUY
  if (it.held) {
    return { fill: 0.25, tone: 'far', label: it.held };
  }
  if (it.fundOk === false) {
    return { fill: 0.25, tone: 'far', label: 'Ditahan: funding positif (SQZ-A butuh funding ≤ 0)' };
  }
  if (d != null && d < 0) {
    return { fill: 1, tone: 'go', label: 'Tembus high 6 jam, tunggu candle 15 menit tutup: body ≥ 45%, volume ≥ 2× & pembeli ≥ 53%' };
  }
  if (d != null && d <= 0.5) {
    return { fill: 0.75, tone: 'near', label: 'Dekat high 6 jam, bersiap breakout SQZ-A' };
  }
  const pct = d == null ? 0 : Math.round(Math.min(1, Math.max(0, 1 - d / 1.2)) * 100);
  return { fill: 0.25, tone: 'far', label: `${pct}% menuju high 6 jam` };
}

/** distance of a price to the item's level in ATRs (same as /api/radar), so the browser can redo it on live ticks */
export function radarDist(it: { strat: 'xs' | 'xb' | 'l8' | 'ob'; side?: 'BUY' | 'SELL'; stage?: string; level: number; trigger: number; atr: number; zt?: number; zb?: number; zh?: number; zl?: number }, price: number | null): number | null {
  if (price == null || !(it.atr > 0)) return null;
  if (it.strat === 'ob') {   // distance to the near edge of the OB candle (wick to wick; body zone until the candle is known), in SL units
    const near = it.side === 'SELL' ? (it.zl ?? it.zb ?? it.trigger) : (it.zh ?? it.zt ?? it.trigger);
    return (it.side === 'SELL' ? near - price : price - near) / it.atr;
  }
  if (it.strat === 'xs') {
    if (it.stage === 'rtx') return (price - it.trigger) / it.atr;
    if (it.stage === 'wait_green') return Math.min(0.25, Math.max(0, (price - it.level) / it.atr));
    return (price - it.level) / it.atr;
  }
  return (it.trigger - price) / it.atr;
}

/** Visibility filter for Radar items:
 *  - P12S Direct (xs): listed once live price is within 0.35 ATR of (or below) the 24-hour low.
 *  - SQZ-A (xb): listed once live price is within 1.2 ATR of (or above) the 6h high.
 *  - OB (retired): limit resting AND price very close. */
export function radarShow(it: { strat: string; stage?: string; dist: number | null }): boolean {
  if (it.strat === 'xs' && (it.stage ?? 'near') === 'near') return it.dist != null && it.dist <= 0.35;
  if (it.strat === 'xb') return it.dist != null && it.dist <= 1.2;
  if (it.strat === 'ob') return it.stage === 'ob_limit' && it.dist != null && it.dist <= OB_NEAR;
  return true;
}

/** Shared comparator used by BOTH Kantor wall board and Trade Radar so list ordering is always identical. */
export function compareRadar(a: RadarGaugeInput & { at?: number }, b: RadarGaugeInput & { at?: number }): number {
  return radarGauge(b).fill - radarGauge(a).fill || (a.dist ?? 9) - (b.dist ?? 9) || (a.at ?? 0) - (b.at ?? 0);
}
