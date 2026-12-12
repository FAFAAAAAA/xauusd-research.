export type RadarGaugeTone = 'far' | 'near' | 'lime' | 'go';

export interface RadarGaugeInput {
  strat: 'xs' | 'xb' | 'l8' | 'ob';
  stage?: 'near' | 'wait_green' | 'rtx' | 'l8_gate' | 'l8_ready' | 'ob_limit' | 'ob_held';
  dist: number | null;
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
 * Progress bar for Radar items:
 * - P12S (xs) only turns green ('go') during active H1 RTx when live price breaks below the green H1 low.
 *   Early stages (near H4 support, or waiting for the first green H1 candle) stay red/yellow so the bar never
 *   signals "ready to enter" hours before entry is actually possible.
 * - P12B (xb) enters immediately on the next H1 close above the BTC +1.8% trigger, so dist <= 0 is green ('go').
 * - L8 (l8) stays red while its BTC trigger (BTC +1% / 2h, above EMA20 M15, smart money >= 0.55) is incomplete; with the
 *   trigger ready the coin is yellow until the live price is above its 4h high (green: buy if the M5 candle closes there).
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
    // owner 12 Dec 2026: red 25% until the H4 breakdown closes · yellow 50% broken, waiting for the green H1 ·
    // yellow-green 75% green H1 formed · green 100% price below the green low, waiting for the H1 close
    if (it.stage === 'rtx') {
      if (d != null && d <= 0) return { fill: 1, tone: 'go', label: 'Di bawah low hijau, tunggu H1 tutup lalu SELL' };
      return { fill: 0.75, tone: 'lime', label: 'H1 hijau sudah terbentuk, tunggu H1 tutup di bawah low hijau' };
    }
    if (it.stage === 'wait_green') {
      return { fill: 0.5, tone: 'near', label: 'Low 10 candle H4 sudah jebol kuat, tunggu 1 candle H1 hijau' };
    }
    return { fill: 0.25, tone: 'far', label: d != null && d <= 0 ? 'Sudah tembus low 10 candle H4, tapi candle H4 belum close'
      : d != null && d <= 0.33 ? 'Sangat dekat low 10 candle H4, belum tembus' : 'Menuju low 10 candle H4' };
  }
  if (d != null && d <= 0) return { fill: 1, tone: 'go', label: 'sudah lolos level, tunggu candle tutup' };
  const fill = d == null ? 0.25 : d <= 0.33 ? 0.75 : d <= 0.66 ? 0.5 : 0.25;
  const pct = d == null ? 0 : Math.round(Math.min(1, Math.max(0, 1 - d)) * 100);
  return { fill, tone: fill >= 0.5 ? 'near' : 'far', label: `${pct}% menuju level` };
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

/** P12S coins are listed only once the live price has broken below the 10-candle H4 low (the H4 candle may still be open);
 *  coins that are merely close stay hidden (owner 12 Dec 2026). Other parts are always listed. */
export function radarShow(it: { strat: string; stage?: string; dist: number | null }): boolean {
  if (it.strat === 'xs' && (it.stage ?? 'near') === 'near') return it.dist != null && it.dist <= 0;
  if (it.strat === 'ob') return it.stage === 'ob_limit' && it.dist != null && it.dist <= OB_NEAR;   // OB: limit resting AND price very close
  return true;
}
