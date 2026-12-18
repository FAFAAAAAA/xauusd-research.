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
 * Progress bar for Radar items (bot 2026.12.16.1: P12S-HF Direct SELL + SQZ-A Direct BUY):
 * - P12S-HF (xs): Direct Market SELL at H1 close below the 6-candle rolling H4 low (no H1 retest).
 *   Stays red ('far') if dual funding gate fails; yellow ('near') while approaching the 6-candle low;
 *   green ('go') once live price breaks below the 6-candle low with funding >= 0 (waiting for H1 close).
 * - SQZ-A (xb): Direct Market BUY at H1 close above the prior 24h high with green body >= 45%, vol >= 1.5x, TBR >= 53%, funding <= 0.
 *   Stays red ('far') if dual funding gate fails or far from 24h high; yellow ('near') within 0.5 ATR of 24h high;
 *   green ('go') once live price breaks above the 24h high with funding <= 0 (waiting for H1 close).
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
      const bodyWeak = (it.bodyAtr != null && it.bodyAtr < 1.2) || (it.br4 != null && it.br4 < 0.45);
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
    return { fill: 1, tone: 'go', label: 'Tembus high 24 jam, tunggu H1 tutup hijau body ≥ 45%, vol ≥ 1,5× & TBR ≥ 53%' };
  }
  if (d != null && d <= 0.5) {
    return { fill: 0.75, tone: 'near', label: 'Dekat high 24 jam, bersiap breakout SQZ-A' };
  }
  const pct = d == null ? 0 : Math.round(Math.min(1, Math.max(0, 1 - d / 1.2)) * 100);
  return { fill: 0.25, tone: 'far', label: `${pct}% menuju high 24 jam` };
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
 *  - P12S-HF Direct (xs): listed once live price is within 0.35 ATR of (or below) the 6-candle H4 low.
 *  - SQZ-A (xb): listed once live price is within 1.2 ATR of (or above) the 24h high.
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
