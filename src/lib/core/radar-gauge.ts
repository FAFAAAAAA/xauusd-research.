/** Entry gates of the live pair (bot 2026.12.25.2). One copy for the server radar, the live list, the coin sheet, Info radar and the
 *  Bitcoin chart, so no two places can disagree about "ditahan" and "lolos". */
export const PAIR = {
  btc24: -0.05, top: 1.15, calm: 0.045, big: 2.5, bigShow: 2.2, body4: 1.2, br4: 0.45,          // P12S SELL (bigShow: the radar leaves out coins further below `big`)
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

/** why P12S would not SELL now (undefined = nothing in the way). `big` = long/short ratio of the coin's top-trader accounts: null = not readable, left out = market question only */
export function xsHeld(m: PairMarket, fundOk?: boolean, big?: number | null): string | undefined {
  if (m.btcDrop == null) return 'Ditahan: BTC 24 jam belum terbaca';
  if (m.btcDrop < PAIR.btc24) return `Ditahan: BTC ${pctId(m.btcDrop)} dalam 24 jam (batas −5%)`;
  if (m.btcDistEma50 == null) return 'Ditahan: EMA50 BTC belum terbaca';
  if (m.btcDistEma50 >= 0) return `Ditahan: BTC H1 di atas EMA50 (${pctId(m.btcDistEma50)})`;
  if (m.spread == null) return 'Ditahan: keadaan pasar 72 jam belum terbaca';
  if (m.spread < PAIR.calm) return `Ditahan: pasar terlalu tenang (jarak antar koin ${num(m.spread * 100, 1)}%, perlu ≥ 4,5%)`;
  if (m.topOn && m.top == null) return 'Ditahan: L/S top trader BTC belum terbaca';
  if (m.topOn && m.top != null && m.top < PAIR.top) return `Ditahan: L/S top trader BTC ${num(m.top, 2)} di bawah 1,15`;
  if (big === null) return 'Ditahan: rasio trader besar koin ini belum terbaca';
  if (big !== undefined && big < PAIR.big) return `Ditahan: rasio trader besar koin ini ${ratioId(big)} (perlu ≥ 2,5)`;
  if (fundOk === false) return 'Ditahan: funding negatif (P12S butuh settled & berjalan ≥ 0)';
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
  /** P12S rolling H4 red body in ATR14 units (need >= 1.2) and body/range ratio (need >= 0.45) */
  bodyAtr?: number | null;
  br4?: number | null;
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
 * Progress bar for Radar items (bot 2026.12.25.2: P12S Direct SELL + SQZ-A Direct BUY):
 * - P12S (xs): Direct Market SELL at H1 close below the 6-candle rolling H4 low (no H1 retest).
 *   Stays red ('far') if dual funding gate fails; yellow ('near') while approaching the 6-candle low;
 *   green ('go') once live price breaks below the 6-candle low with funding >= 0 (waiting for H1 close).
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
      return { fill: 0.5, tone: 'near', label: 'Low 6 candle H4 sudah jebol kuat, tunggu 1 candle H1 hijau' };
    }
    if (it.held) {
      return { fill: 0.25, tone: 'far', label: it.held };
    }
    if (it.fundOk === false) {
      return { fill: 0.25, tone: 'far', label: 'Ditahan: funding belum ≥ 0 (dual funding fail-closed)' };
    }
    if (d != null && d <= 0) {
      const bodyWeak = (it.bodyAtr != null && it.bodyAtr < PAIR.body4) || (it.br4 != null && it.br4 < PAIR.br4);
      if (bodyWeak) {
        const ratio = it.bodyAtr != null ? Math.min(1, Math.max(0, it.bodyAtr / 1.2)) : 0.5;
        return {
          fill: Math.round((0.58 + 0.32 * ratio) * 100) / 100,
          tone: 'near',
          label: `Tembus low 6 H4, body H4 baru ${it.bodyAtr != null ? it.bodyAtr.toFixed(2).replace('.', ',') : '–'}× ATR (perlu ≥ 1,2 ATR)`,
        };
      }
      return { fill: 1, tone: 'go', label: 'Tembus low 6 candle H4, body H4 ≥ 1,2 ATR — siap SELL di tutup H1' };
    }
    if (d != null && d <= 0.35) {
      return { fill: 0.55, tone: 'near', label: 'Sangat dekat low 6 candle H4, belum tembus' };
    }
    return { fill: 0.25, tone: 'far', label: 'Menuju low 6 candle H4' };
  }
  // xb = SQZ-A Direct BUY
  if (it.held) {
    return { fill: 0.25, tone: 'far', label: it.held };
  }
  if (it.fundOk === false) {
    return { fill: 0.25, tone: 'far', label: 'Ditahan: funding positif (SQZ-A butuh funding ≤ 0)' };
  }
  if (d != null && d <= 0) {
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
 *  - P12S Direct (xs): listed once live price is within 0.35 ATR of (or below) the 6-candle H4 low.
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
